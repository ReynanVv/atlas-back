import test from 'node:test'
import assert from 'node:assert/strict'
import {
  atlasAllowedOrigins,
  isDemoEnabled,
  isProductionRuntime,
  requireSessionSecret,
  resolveInviteBaseUrl,
} from '../src/security.js'

test('Render is treated as production even when NODE_ENV is absent', () => {
  assert.equal(isProductionRuntime({ RENDER: 'true' }), true)
})

test('demo cannot be enabled on Render or NODE_ENV production', () => {
  assert.equal(isDemoEnabled({ ATLAS_DEMO_ENABLED: 'true', RENDER: 'true' }), false)
  assert.equal(isDemoEnabled({ ATLAS_DEMO_ENABLED: 'true', NODE_ENV: 'production' }), false)
  assert.equal(isDemoEnabled({ ATLAS_DEMO_ENABLED: 'true', NODE_ENV: 'development' }), true)
})

test('production requires a strong session secret', () => {
  assert.throws(
    () => requireSessionSecret('short', { NODE_ENV: 'production' }),
    /48 caracteres/
  )
  assert.equal(
    requireSessionSecret('x'.repeat(48), { NODE_ENV: 'production' }),
    'x'.repeat(48)
  )
})

test('localhost CORS origins are excluded in production', () => {
  const production = atlasAllowedOrigins({ NODE_ENV: 'production' })
  assert.equal(production.has('http://localhost:5173'), false)
  assert.equal(production.has('https://atlas-front-kl8a.onrender.com'), true)

  const development = atlasAllowedOrigins({ NODE_ENV: 'development' })
  assert.equal(development.has('http://localhost:5173'), true)
})

test('resolveInviteBaseUrl only accepts allowlisted origins and supports local dev', () => {
  const devOrigins = atlasAllowedOrigins({ NODE_ENV: 'development' })
  assert.equal(
    resolveInviteBaseUrl('http://localhost:5173', devOrigins, { NODE_ENV: 'development' }),
    'http://localhost:5173'
  )
  assert.equal(
    resolveInviteBaseUrl('https://evil.example', devOrigins, { NODE_ENV: 'development' }),
    'https://atlas-front-kl8a.onrender.com'
  )

  const prodOrigins = atlasAllowedOrigins({ NODE_ENV: 'production' })
  assert.equal(
    resolveInviteBaseUrl('http://localhost:5173', prodOrigins, { NODE_ENV: 'production' }),
    'https://atlas-front-kl8a.onrender.com'
  )
  assert.equal(
    resolveInviteBaseUrl('https://atlas-live-i72f.onrender.com', prodOrigins, { NODE_ENV: 'production' }),
    'https://atlas-live-i72f.onrender.com'
  )
})
