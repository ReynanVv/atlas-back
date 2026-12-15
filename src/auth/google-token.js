import crypto from 'node:crypto'

export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
export const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com'])

const MAX_CREDENTIAL_LENGTH = 4096
const CLOCK_SKEW_MS = 60_000
const MIN_CACHE_MS = 5 * 60_000
const MAX_CACHE_MS = 6 * 60 * 60_000

export function googleClientIds(env = process.env) {
  return String(env.GOOGLE_CLIENT_ID || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
}

function decodeBase64UrlJson(segment) {
  const raw = Buffer.from(segment, 'base64url').toString('utf8')
  const parsed = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Segmento JWT inválido.')
  }
  return parsed
}

function parseMaxAgeMs(cacheControl) {
  const match = /max-age=(\d+)/i.exec(String(cacheControl || ''))
  if (!match) return 60 * 60_000
  const ms = Number(match[1]) * 1000
  return Math.min(MAX_CACHE_MS, Math.max(MIN_CACHE_MS, ms))
}

function sanitizePictureUrl(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 500) return null
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && /^lh[0-9]+\.googleusercontent\.com$/.test(parsed.hostname) ? parsed.toString() : null
  } catch {
    return null
  }
}

function sanitizeDisplayName(name, email) {
  const cleaned = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : ''
  if (cleaned) return cleaned.slice(0, 120)
  const fallback = String(email || '').split('@')[0]?.trim() || 'Usuário Atlas'
  return fallback.slice(0, 120)
}

export function createGoogleTokenVerifier({
  clientIds,
  fetchImpl = fetch,
  jwksUrl = GOOGLE_JWKS_URL,
  now = () => Date.now(),
}) {
  const allowedAudiences = new Set((clientIds || []).map((id) => String(id).trim()).filter(Boolean))
  let cachedKeys = new Map()
  let cacheExpiresAt = 0

  async function loadKeys(forceRefresh = false) {
    if (!forceRefresh && cachedKeys.size > 0 && now() < cacheExpiresAt) {
      return cachedKeys
    }
    const response = await fetchImpl(jwksUrl, {
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(8000) : undefined,
    })
    if (!response.ok) throw new Error('Falha ao carregar chaves públicas do Google.')
    const data = await response.json()
    if (!Array.isArray(data?.keys) || !data.keys.length) {
      throw new Error('Chaves públicas do Google indisponíveis.')
    }
    const nextKeys = new Map()
    for (const jwk of data.keys) {
      if (jwk?.kid && jwk?.kty === 'RSA') nextKeys.set(jwk.kid, jwk)
    }
    cachedKeys = nextKeys
    cacheExpiresAt = now() + parseMaxAgeMs(response.headers?.get?.('cache-control'))
    return cachedKeys
  }

  return async function verifyGoogleIdToken(credential) {
    if (!allowedAudiences.size) throw new Error('Login com Google não configurado.')
    if (typeof credential !== 'string' || !credential || credential.length > MAX_CREDENTIAL_LENGTH) {
      throw new Error('Credencial Google inválida.')
    }

    const parts = credential.split('.')
    if (parts.length !== 3 || parts.some((part) => !part)) {
      throw new Error('Formato de token Google inválido.')
    }

    const [headerSeg, payloadSeg, signatureSeg] = parts
    const header = decodeBase64UrlJson(headerSeg)
    const payload = decodeBase64UrlJson(payloadSeg)

    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
      throw new Error('Algoritmo ou chave do token Google inválido.')
    }

    let keys = await loadKeys(false)
    let jwk = keys.get(header.kid)
    if (!jwk) {
      keys = await loadKeys(true)
      jwk = keys.get(header.kid)
    }
    if (!jwk) throw new Error('Chave de assinatura Google não encontrada.')

    const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' })
    const signingInput = Buffer.from(`${headerSeg}.${payloadSeg}`, 'utf8')
    const signature = Buffer.from(signatureSeg, 'base64url')
    const verified = crypto.verify('RSA-SHA256', signingInput, publicKey, signature)
    if (!verified) throw new Error('Assinatura do token Google inválida.')

    const currentMs = now()
    if (!GOOGLE_ISSUERS.has(payload.iss)) throw new Error('Emissor Google inválido.')
    if (!allowedAudiences.has(payload.aud)) throw new Error('Client ID Google inválido.')
    if (typeof payload.exp !== 'number' || payload.exp * 1000 <= currentMs - CLOCK_SKEW_MS) {
      throw new Error('Token Google expirado.')
    }
    if (typeof payload.nbf === 'number' && payload.nbf * 1000 > currentMs + CLOCK_SKEW_MS) {
      throw new Error('Token Google ainda não é válido.')
    }
    if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 255) {
      throw new Error('Identificador Google inválido.')
    }
    if (payload.email_verified !== true) {
      throw new Error('Sua conta Google precisa ter um e-mail verificado.')
    }

    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : ''
    if (!email || !email.includes('@') || email.length > 255) {
      throw new Error('E-mail Google inválido.')
    }

    return {
      sub: payload.sub.trim(),
      email,
      name: sanitizeDisplayName(payload.name, email),
      picture: sanitizePictureUrl(payload.picture),
    }
  }
}

export const GOOGLE_TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo'
export const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo'

export function createGoogleAccessTokenVerifier({
  clientIds,
  fetchImpl = fetch,
  tokeninfoUrl = GOOGLE_TOKENINFO_URL,
  userinfoUrl = GOOGLE_USERINFO_URL,
}) {
  const allowedAudiences = new Set((clientIds || []).map((id) => String(id).trim()).filter(Boolean))

  return async function verifyGoogleAccessToken(accessToken) {
    if (!allowedAudiences.size) throw new Error('Login com Google não configurado.')
    if (typeof accessToken !== 'string' || !accessToken || accessToken.length > MAX_CREDENTIAL_LENGTH) {
      throw new Error('Token Google inválido.')
    }

    const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(8000) : undefined
    const [infoRes, userRes] = await Promise.all([
      fetchImpl(tokeninfoUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ access_token: accessToken }).toString(),
        signal,
      }),
      fetchImpl(userinfoUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal,
      }),
    ])

    if (!infoRes.ok || !userRes.ok) {
      throw new Error('Não foi possível validar sua conta Google.')
    }

    const [info, profile] = await Promise.all([infoRes.json(), userRes.json()])
    if (!allowedAudiences.has(String(info?.aud || '').trim())) {
      throw new Error('Client ID Google inválido.')
    }
    if (Number(info?.expires_in || 0) <= 0) {
      throw new Error('Token Google expirado.')
    }

    const sub = typeof profile?.sub === 'string' ? profile.sub.trim() : ''
    if (!sub || sub.length > 255) throw new Error('Identificador Google inválido.')
    if (info?.sub && String(info.sub).trim() !== sub) {
      throw new Error('Identificador Google inconsistente.')
    }
    if (profile?.email_verified !== true) {
      throw new Error('Sua conta Google precisa ter um e-mail verificado.')
    }

    const email = typeof profile?.email === 'string' ? profile.email.trim().toLowerCase() : ''
    if (!email || !email.includes('@') || email.length > 255) {
      throw new Error('E-mail Google inválido.')
    }

    return {
      sub,
      email,
      name: sanitizeDisplayName(profile.name, email),
      picture: sanitizePictureUrl(profile.picture),
    }
  }
}
