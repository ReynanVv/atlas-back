import { consumeInvitation } from './invitations.js'
import crypto from 'node:crypto'
import { createGoogleAccessTokenVerifier, createGoogleTokenVerifier, googleClientIds } from './google-token.js'

export async function ensureGoogleAuthSchema(pool) {
  await pool.query(`
    ALTER TABLE atlas_users ADD COLUMN IF NOT EXISTS google_sub TEXT;
    ALTER TABLE atlas_sessions ADD COLUMN IF NOT EXISTS auth_method TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_atlas_users_google_sub
      ON atlas_users(google_sub)
      WHERE google_sub IS NOT NULL;
  `)
}

async function ensureUserProfile(client, userId, profile) {
  await client.query(
    `INSERT INTO atlas_user_profiles (id, user_id, profile)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, profile) DO NOTHING`,
    [crypto.randomUUID(), userId, profile]
  )
  const { rows } = await client.query(
    'SELECT profile FROM atlas_user_profiles WHERE user_id = $1 ORDER BY profile',
    [userId]
  )
  return rows.map((row) => row.profile)
}

async function resolveInvitation(client, inviteToken, atlasInviteHash) {
  if (!inviteToken) return { invitation: null, error: null }
  const inviteHash = atlasInviteHash(inviteToken)
  const { rows } = await client.query(
    `SELECT id, trainer_id, student_email, accepted_at, expires_at
     FROM atlas_invitations
     WHERE token_hash = $1
     FOR UPDATE`,
    [inviteHash]
  )
  const invitation = rows[0]
  if (!invitation) return { invitation: null, error: { status: 404, message: 'Convite inválido.' } }
  if (invitation.accepted_at) return { invitation: null, error: { status: 409, message: 'Este convite já foi aceito.' } }
  if (invitation.expires_at && new Date(invitation.expires_at) < new Date()) {
    return {
      invitation: null,
      error: { status: 410, message: 'Este convite expirou. Solicite um novo link ao treinador.' },
    }
  }
  return { invitation, error: null }
}

export function registerGoogleAuthRoutes({
  app,
  pool,
  authLimit,
  atlasCreateSession,
  atlasInviteHash,
  createTrainerStudentLink,
  hashPassword,
  verifier,
  accessTokenVerifier,
  env = process.env,
  sessionResponse=(_res,token)=>token,
  checkFactor=async()=> 'ok',
  googleBudget=async()=>true,
}) {
  const clientIds = googleClientIds(env)
  const primaryClientId = clientIds[0] || ''
  const verifyGoogleToken = verifier || createGoogleTokenVerifier({ clientIds })
  const verifyGoogleAccessToken = accessTokenVerifier || createGoogleAccessTokenVerifier({ clientIds })

  app.get('/atlas-api/auth/providers', (_req, res) => {
    res.json({
      google: {
        enabled: Boolean(primaryClientId),
        clientId: primaryClientId,
      },
    })
  })

  app.post('/atlas-api/auth/google', authLimit, async (req, res, next) => {
    try {
      if (!primaryClientId && !verifier && !accessTokenVerifier) {
        return res.status(503).json({ error: 'Login com Google não está configurado neste ambiente.' })
      }

      const credential = typeof req.body?.credential === 'string' ? req.body.credential.trim() : ''
      const accessToken = typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim() : ''
      const inviteToken = typeof req.body?.inviteToken === 'string' ? req.body.inviteToken.trim() : ''
      const requestedRole = req.body?.role === 'trainer' || req.body?.role === 'student'
        ? req.body.role
        : null

      if ((!credential && !accessToken) || credential.length > 4096 || accessToken.length > 4096) {
        return res.status(400).json({ error: 'Credencial Google inválida.' })
      }

      let identity
      try {
        identity = credential
          ? await verifyGoogleToken(credential)
          : await verifyGoogleAccessToken(accessToken)
      } catch (verifyError) {
        const message = verifyError instanceof Error && /verificado/i.test(verifyError.message)
          ? verifyError.message
          : 'Não foi possível validar sua conta Google. Tente novamente.'
        return res.status(401).json({ error: message })
      }

      if(!await googleBudget(identity.sub))return res.status(429).json({error:'Muitas tentativas.'})
      const client = await pool.connect()
      try {
        await client.query('BEGIN')

        const { invitation, error: inviteError } = await resolveInvitation(client, inviteToken, atlasInviteHash)
        if (inviteError) {
          await client.query('ROLLBACK')
          return res.status(inviteError.status).json({ error: inviteError.message })
        }

        let user = (await client.query(
          `SELECT id, name, email, role, avatar_url AS "avatarUrl", trainer_public AS "trainerPublic", google_sub,mfa_secret,mfa_last_step
           FROM atlas_users
           WHERE google_sub = $1 FOR UPDATE`,
          [identity.sub]
        )).rows[0]

        if (!user) {
          user = (await client.query(
            `SELECT id, name, email, role, avatar_url AS "avatarUrl", trainer_public AS "trainerPublic", google_sub,mfa_secret,mfa_last_step
             FROM atlas_users
             WHERE email = $1 FOR UPDATE`,
            [identity.email]
          )).rows[0]

          if (user && user.google_sub !== identity.sub) {
            await client.query('ROLLBACK')
            return res.status(409).json({ error: 'Este e-mail já possui uma conta. Entre pelo método original; o vínculo automático está desativado.' })
          }
        }

        if (user) {
          const factor=await checkFactor(client,user,req.body?.mfaCode)
          if(factor!=='ok'){
            await client.query('ROLLBACK')
            return factor==='required'?res.json({mfaRequired:true}):res.status(401).json({error:'Código incorreto.'})
          }
          if (invitation && invitation.trainer_id === user.id) {
            await client.query('ROLLBACK')
            return res.status(400).json({ error: 'Você não pode aceitar o próprio convite.' })
          }
          const updated = await client.query(
            `UPDATE atlas_users
             SET google_sub = $2,
                 avatar_url = COALESCE(avatar_url, $3)
             WHERE id = $1 AND google_sub = $2
             RETURNING id, name, email, role, avatar_url AS "avatarUrl", trainer_public AS "trainerPublic"`,
            [user.id, identity.sub, identity.picture]
          )
          const account = updated.rows[0]
          const sessionRole = invitation ? 'student' : account.role
          const profiles = await ensureUserProfile(client, account.id, account.role)
          const finalProfiles = invitation
            ? await ensureUserProfile(client, account.id, 'student')
            : profiles

          if (invitation) {
            await consumeInvitation(client, invitation.id, account.email)
            await createTrainerStudentLink(client, {
              trainerId: invitation.trainer_id,
              studentId: account.id,
              studentName: account.name,
              source: 'invite',
            })
          }

          const token = await atlasCreateSession(account.id, sessionRole, client, 'google')
          await client.query('COMMIT')
          return res.json({
            token:sessionResponse(res,token),
            user: {
              id: account.id,
              name: account.name,
              email: account.email,
              role: sessionRole,
              avatarUrl: account.avatarUrl || null,
              trainerPublic: Boolean(account.trainerPublic),
              profiles: finalProfiles,
            },
            invitationAccepted: Boolean(invitation),
          })
        }

        const role = invitation ? 'student' : requestedRole
        if (!role) {
          await client.query('ROLLBACK')
          return res.json({
            needsRole: true,
            profile: {
              name: identity.name,
              email: identity.email,
              picture: identity.picture,
            },
          })
        }

        const userId = crypto.randomUUID()
        const randomPasswordHash = await hashPassword(crypto.randomBytes(32).toString('hex'))
        await client.query(
          `INSERT INTO atlas_users (id, name, email, role, password_hash, avatar_url, google_sub, email_verified_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
          [userId, identity.name, identity.email, role, randomPasswordHash, identity.picture, identity.sub]
        )
        const profiles = await ensureUserProfile(client, userId, role)

        if (invitation) {
          await consumeInvitation(client, invitation.id, identity.email)
          await createTrainerStudentLink(client, {
            trainerId: invitation.trainer_id,
            studentId: userId,
            studentName: identity.name,
            source: 'invite',
          })
        }

        const token = await atlasCreateSession(userId, role, client, 'google')
        await client.query('COMMIT')
        return res.status(201).json({
          token:sessionResponse(res,token),
          user: {
            id: userId,
            name: identity.name,
            email: identity.email,
            role,
            avatarUrl: identity.picture,
            trainerPublic: false,
            profiles,
          },
          invitationAccepted: Boolean(invitation),
        })
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
      } finally {
        client.release()
      }
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message })
      next(error)
    }
  })
}
