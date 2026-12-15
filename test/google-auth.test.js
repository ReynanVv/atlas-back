import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { createGoogleAccessTokenVerifier, createGoogleTokenVerifier, googleClientIds } from '../src/auth/google-token.js'
import { registerGoogleAuthRoutes } from '../src/auth/google-routes.js'

function makeRsaKey(kid = 'key-1') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }
  return { kid, jwk, privateKey }
}

function signJwt({ header, payload, privateKey }) {
  const headerSeg = Buffer.from(JSON.stringify(header)).toString('base64url')
  const payloadSeg = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const signingInput = `${headerSeg}.${payloadSeg}`
  const signature = crypto.sign('RSA-SHA256', Buffer.from(signingInput), privateKey).toString('base64url')
  return `${signingInput}.${signature}`
}

function fakeJwksFetch(keysList) {
  let calls = 0
  const fetchImpl = async () => {
    const keys = Array.isArray(keysList[calls]) ? keysList[calls] : keysList[keysList.length - 1]
    calls += 1
    return {
      ok: true,
      headers: { get: () => 'public, max-age=3600' },
      json: async () => ({ keys }),
    }
  }
  return { fetchImpl, getCalls: () => calls }
}

test('googleClientIds splits comma-separated env values cleanly', () => {
  assert.deepEqual(googleClientIds({ GOOGLE_CLIENT_ID: ' id-1 , id-2 ,, ' }), ['id-1', 'id-2'])
  assert.deepEqual(googleClientIds({}), [])
})

test('createGoogleTokenVerifier validates RS256 token and sanitizes profile', async () => {
  const key = makeRsaKey('k1')
  const nowMs = 1_800_000_000_000
  const { fetchImpl } = fakeJwksFetch([[key.jwk]])
  const verify = createGoogleTokenVerifier({
    clientIds: ['client-123.apps.googleusercontent.com'],
    fetchImpl,
    now: () => nowMs,
  })

  const token = signJwt({
    header: { alg: 'RS256', kid: 'k1', typ: 'JWT' },
    payload: {
      iss: 'https://accounts.google.com',
      aud: 'client-123.apps.googleusercontent.com',
      sub: 'google-sub-42',
      email: '  Ana@Example.com ',
      email_verified: true,
      name: '  Ana   Silva  ',
      picture: 'https://lh3.googleusercontent.com/a/photo',
      exp: Math.floor(nowMs / 1000) + 300,
    },
    privateKey: key.privateKey,
  })

  const identity = await verify(token)
  assert.deepEqual(identity, {
    sub: 'google-sub-42',
    email: 'ana@example.com',
    name: 'Ana Silva',
    picture: 'https://lh3.googleusercontent.com/a/photo',
  })
})

test('createGoogleTokenVerifier rejects invalid signature, audience, issuer, expiry, and unverified email', async () => {
  const key = makeRsaKey('k1')
  const otherKey = makeRsaKey('k1')
  const nowMs = 1_800_000_000_000
  const { fetchImpl } = fakeJwksFetch([[key.jwk]])
  const verify = createGoogleTokenVerifier({
    clientIds: ['expected-aud'],
    fetchImpl,
    now: () => nowMs,
  })

  const basePayload = {
    iss: 'https://accounts.google.com',
    aud: 'expected-aud',
    sub: 'sub-1',
    email: 'user@example.com',
    email_verified: true,
    exp: Math.floor(nowMs / 1000) + 300,
  }

  const badSig = signJwt({ header: { alg: 'RS256', kid: 'k1' }, payload: basePayload, privateKey: otherKey.privateKey })
  await assert.rejects(() => verify(badSig), /Assinatura/)

  const badAud = signJwt({ header: { alg: 'RS256', kid: 'k1' }, payload: { ...basePayload, aud: 'wrong-aud' }, privateKey: key.privateKey })
  await assert.rejects(() => verify(badAud), /Client ID/)

  const badIss = signJwt({ header: { alg: 'RS256', kid: 'k1' }, payload: { ...basePayload, iss: 'https://evil.test' }, privateKey: key.privateKey })
  await assert.rejects(() => verify(badIss), /Emissor/)

  const expired = signJwt({ header: { alg: 'RS256', kid: 'k1' }, payload: { ...basePayload, exp: Math.floor(nowMs / 1000) - 120 }, privateKey: key.privateKey })
  await assert.rejects(() => verify(expired), /expirado/)

  const unverified = signJwt({ header: { alg: 'RS256', kid: 'k1' }, payload: { ...basePayload, email_verified: false }, privateKey: key.privateKey })
  await assert.rejects(() => verify(unverified), /verificado/)

  const noneAlg = `${Buffer.from(JSON.stringify({ alg: 'none', kid: 'k1' })).toString('base64url')}.${Buffer.from(JSON.stringify(basePayload)).toString('base64url')}.sig`
  await assert.rejects(() => verify(noneAlg), /Algoritmo/)
})

test('createGoogleTokenVerifier refreshes JWKS once on unknown kid', async () => {
  const oldKey = makeRsaKey('k-old')
  const newKey = makeRsaKey('k-new')
  const nowMs = 1_800_000_000_000
  const { fetchImpl, getCalls } = fakeJwksFetch([[oldKey.jwk], [newKey.jwk]])
  const verify = createGoogleTokenVerifier({
    clientIds: ['aud-1'],
    fetchImpl,
    now: () => nowMs,
  })

  const token = signJwt({
    header: { alg: 'RS256', kid: 'k-new' },
    payload: {
      iss: 'accounts.google.com',
      aud: 'aud-1',
      sub: 'sub-rot',
      email: 'rot@example.com',
      email_verified: true,
      picture: 'javascript:alert(1)',
      exp: Math.floor(nowMs / 1000) + 300,
    },
    privateKey: newKey.privateKey,
  })

  const identity = await verify(token)
  assert.equal(getCalls(), 2)
  assert.equal(identity.picture, null)
})

function createRouteHarness({ users = [], invitations = [], env = { GOOGLE_CLIENT_ID: 'google-client-1' }, verifier }) {
  const routes = new Map()
  const app = {
    get: (path, ...handlers) => routes.set(`GET ${path}`, handlers),
    post: (path, ...handlers) => routes.set(`POST ${path}`, handlers),
  }
  const linked = []
  const profiles = new Map()

  const client = {
    async query(sql, params = []) {
      if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql.trim())) return { rows: [], rowCount: 0 }
      if (sql.includes('FROM atlas_invitations')) {
        const match = invitations.find((inv) => inv.token_hash === params[0])
        return { rows: match ? [match] : [], rowCount: match ? 1 : 0 }
      }
      if (sql.includes('WHERE google_sub = $1')) {
        const match = users.find((u) => u.google_sub === params[0])
        return { rows: match ? [match] : [], rowCount: match ? 1 : 0 }
      }
      if (sql.includes('WHERE email = $1')) {
        const match = users.find((u) => u.email === params[0])
        return { rows: match ? [match] : [], rowCount: match ? 1 : 0 }
      }
      if (sql.includes('UPDATE atlas_users')) {
        const user = users.find((u) => u.id === params[0])
        user.google_sub = user.google_sub || params[1]
        user.avatarUrl = user.avatarUrl || params[2]
        return { rows: [user], rowCount: 1 }
      }
      if (sql.includes('INSERT INTO atlas_users')) {
        const created = {
          id: params[0],
          name: params[1],
          email: params[2],
          role: params[3],
          password_hash: params[4],
          avatarUrl: params[5],
          google_sub: params[6],
          trainerPublic: false,
        }
        users.push(created)
        return { rows: [created], rowCount: 1 }
      }
      if (sql.includes('INSERT INTO atlas_user_profiles')) {
        const set = profiles.get(params[1]) || new Set()
        set.add(params[2])
        profiles.set(params[1], set)
        return { rows: [], rowCount: 1 }
      }
      if (sql.includes('SELECT profile FROM atlas_user_profiles')) {
        const list = [...(profiles.get(params[0]) || [])].sort()
        return { rows: list.map((profile) => ({ profile })), rowCount: list.length }
      }
      if (sql.includes('UPDATE atlas_invitations')) {
        const inv = invitations.find((i) => i.id === params[0])
        if (inv) inv.accepted_at = new Date().toISOString()
        return { rows: [], rowCount: 1 }
      }
      throw new Error(`Unexpected SQL in test: ${sql}`)
    },
    release() {},
  }

  registerGoogleAuthRoutes({
    app,
    pool: { connect: async () => client },
    authLimit: (_req, _res, next) => next(),
    atlasCreateSession: async (userId, role) => `sess:${userId}:${role}`,
    atlasInviteHash: (token) => `hash:${token}`,
    createTrainerStudentLink: async (_c, payload) => { linked.push(payload) },
    hashPassword: async (pw) => `hashed:${pw.slice(0, 8)}`,
    verifier,
    env,
  })

  async function invoke(method, path, body = {}) {
    const handlers = routes.get(`${method} ${path}`)
    assert.ok(handlers, `Route not registered: ${method} ${path}`)
    let statusCode = 200
    let payload
    const req = { body }
    const res = {
      status(code) { statusCode = code; return this },
      json(data) { payload = data; return this },
    }
    for (const handler of handlers) {
      let advanced = false
      await handler(req, res, (err) => {
        if (err) throw err
        advanced = true
      })
      if (!advanced) break
    }
    return { status: statusCode, body: payload }
  }

  return { invoke, users, linked }
}

test('auth providers route reports Google enabled state safely', async () => {
  const disabled = createRouteHarness({ env: {} })
  const r1 = await disabled.invoke('GET', '/atlas-api/auth/providers')
  assert.deepEqual(r1.body, { google: { enabled: false, clientId: '' } })

  const enabled = createRouteHarness({ env: { GOOGLE_CLIENT_ID: 'pub-client-id' } })
  const r2 = await enabled.invoke('GET', '/atlas-api/auth/providers')
  assert.deepEqual(r2.body, { google: { enabled: true, clientId: 'pub-client-id' } })
})

test('google auth asks for role for new users, creates account with role, and links invites as student', async () => {
  const identity = { sub: 'sub-99', email: 'novo@atlas.app', name: 'Novo User', picture: 'https://img.test/p.png' }
  const { invoke, users, linked } = createRouteHarness({
    invitations: [{ id: 'inv-1', trainer_id: 'tr-1', token_hash: 'hash:tok-ok', accepted_at: null, expires_at: null }],
    verifier: async () => identity,
  })

  const askRole = await invoke('POST', '/atlas-api/auth/google', { credential: 'valid-jwt' })
  assert.equal(askRole.status, 200)
  assert.equal(askRole.body.needsRole, true)
  assert.equal(users.length, 0)

  const invited = await invoke('POST', '/atlas-api/auth/google', { credential: 'valid-jwt', inviteToken: 'tok-ok' })
  assert.equal(invited.status, 201)
  assert.equal(invited.body.user.role, 'student')
  assert.equal(invited.body.invitationAccepted, true)
  assert.equal(linked.length, 1)
  assert.equal(linked[0].trainerId, 'tr-1')
})

test('google auth rejects email already linked to another google account', async () => {
  const { invoke } = createRouteHarness({
    users: [{ id: 'u-1', name: 'Existing', email: 'dup@atlas.app', role: 'trainer', google_sub: 'other-sub', avatarUrl: null, trainerPublic: false }],
    verifier: async () => ({ sub: 'new-sub', email: 'dup@atlas.app', name: 'Attacker', picture: null }),
  })
  const res = await invoke('POST', '/atlas-api/auth/google', { credential: 'valid-jwt' })
  assert.equal(res.status, 409)
})

test('google auth blocks trainer from accepting own invite link', async () => {
  const { invoke, linked } = createRouteHarness({
    users: [{ id: 'tr-1', name: 'Coach', email: 'coach@atlas.app', role: 'trainer', google_sub: 'sub-tr', avatarUrl: null, trainerPublic: false }],
    invitations: [{ id: 'inv-self', trainer_id: 'tr-1', token_hash: 'hash:self-tok', accepted_at: null, expires_at: null }],
    verifier: async () => ({ sub: 'sub-tr', email: 'coach@atlas.app', name: 'Coach', picture: null }),
  })
  const res = await invoke('POST', '/atlas-api/auth/google', { credential: 'valid-jwt', inviteToken: 'self-tok' })
  assert.equal(res.status, 400)
  assert.equal(linked.length, 0)
})

test('createGoogleAccessTokenVerifier validates aud, expiry, sub, and email_verified', async () => {
  const makeFetch = ({ info, profile }) => async (url) => ({
    ok: true,
    json: async () => (url.includes('tokeninfo') ? info : profile),
  })

  const valid = createGoogleAccessTokenVerifier({
    clientIds: ['aud-ok'],
    fetchImpl: makeFetch({
      info: { aud: 'aud-ok', sub: 'sub-1', expires_in: '3500' },
      profile: { sub: 'sub-1', email: 'Test@Atlas.app', email_verified: true, name: 'Test User', picture: 'https://lh3.googleusercontent.com/a.jpg' },
    }),
  })
  assert.deepEqual(await valid('ya29.valid'), {
    sub: 'sub-1',
    email: 'test@atlas.app',
    name: 'Test User',
    picture: 'https://lh3.googleusercontent.com/a.jpg',
  })

  const wrongAud = createGoogleAccessTokenVerifier({
    clientIds: ['aud-ok'],
    fetchImpl: makeFetch({
      info: { aud: 'other-aud', sub: 'sub-1', expires_in: '3500' },
      profile: { sub: 'sub-1', email: 'test@atlas.app', email_verified: true },
    }),
  })
  await assert.rejects(() => wrongAud('ya29.bad'), /Client ID/)

  const unverified = createGoogleAccessTokenVerifier({
    clientIds: ['aud-ok'],
    fetchImpl: makeFetch({
      info: { aud: 'aud-ok', sub: 'sub-1', expires_in: '3500' },
      profile: { sub: 'sub-1', email: 'test@atlas.app', email_verified: false },
    }),
  })
  await assert.rejects(() => unverified('ya29.unverified'), /verificado/)
})

test('Google cannot claim existing password account by email', async () => {
  const users = [{id:'local',name:'Local',email:'local@example.com',role:'student',google_sub:null}]
  const {invoke}=createRouteHarness({users,verifier:async()=>({sub:'google-new',email:'local@example.com',name:'Local'})})
  const result=await invoke('POST','/atlas-api/auth/google',{credential:'verified'})
  assert.equal(result.status,409)
  assert.equal(users[0].google_sub,null)
  assert.equal(result.body.token,undefined)
})
