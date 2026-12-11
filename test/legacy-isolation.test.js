import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const source = readFileSync(new URL('../server.js', import.meta.url), 'utf8')

test('Atlas startup no longer initializes financial tables or mounts financial endpoints', () => {
  assert.doesNotMatch(source, /\bcf_[a-z_]+\b/i)
  assert.doesNotMatch(source, /app\.(?:get|post|put|patch|delete|use)\(['"]\/api(?:\/|['"])/)
  assert.doesNotMatch(source, /await ensureSchema\(/)
  assert.match(source, /await ensureAtlasSchema\(\)/)
  assert.match(source, /await ensureAtlasExtraSchema\(pool\)/)
  assert.match(source, /await ensureAtlasImprovementsSchema\(pool\)/)
  assert.match(source, /await ensureGoogleAuthSchema\(pool\)/)
})

test('financial static UI and catch-all SPA fallback are not served by Atlas', () => {
  for (const file of ['index.html', 'app.js', 'styles.css']) {
    assert.equal(existsSync(new URL('../public/' + file, import.meta.url)), false)
  }
  assert.doesNotMatch(source, /express\.static\(|res\.sendFile\(/)
  assert.match(source, /app\.get\('\/atlas-api\/health'/)
  assert.match(source, /res\.status\(404\)\.json\(/)
})

test('Atlas retains rate limiting, bearer authentication and production demo guards', () => {
  assert.match(source, /app\.use\('\/atlas-api', atlasApiLimit\)/)
  assert.match(source, /header\.startsWith\('Bearer '\)/)
  assert.match(source, /app\.use\('\/atlas-api\/demo', requireDemoEnabled\)/)
  assert.match(source, /app\.use\('\/atlas-api\/auth\/demo-login', requireDemoEnabled\)/)
  assert.match(source, /app\.use\('\/atlas-demo', requireDemoEnabled\)/)
})
