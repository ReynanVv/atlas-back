import test from 'node:test'
import assert from 'node:assert/strict'
import { requireActiveLink, validateExerciseReferences, validateTemplateReference } from '../src/improvements/access.js'
import { invitationError, lockInvitation } from '../src/auth/invitations.js'
import { registerWorkoutCopyRoutes } from '../src/improvements/workout-copy-routes.js'
import { registerSessionRoutes } from '../src/improvements/session-routes.js'
import { loadOwnedWorkout } from '../src/improvements/workout-data.js'

const owned = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const pres = ids => [{ exercises: ids.map(exerciseId => ({ exerciseId })) }]
function routeHarness(register, pool, method, path) {
  let handler
  const app = Object.fromEntries(['get','post','put','patch','delete'].map(verb => [verb, (route, ...handlers) => {
    if (verb === method && route === path) handler = handlers.at(-1)
  }]))
  register({ app, pool, atlasRequireAuth: () => {}, atlasRole: () => () => {} })
  assert.ok(handler)
  return async req => {
    const result = { status: 200, body: null }
    const res = { status(code) { result.status = code; return this }, json(body) { result.body = body; return this } }
    await handler(req, res, error => { throw error })
    return result
  }
}

test('rejects private exercises of another trainer, even mixed with allowed exercises', async () => {
  const db = { async query(sql, args) {
    assert.match(sql, /owner_id IS NULL OR owner_id = \$2/)
    assert.deepEqual(args, [[owned, other], 'trainer-a'])
    return { rows: [{ id: owned }] }
  } }
  await assert.rejects(validateExerciseReferences(db, 'trainer-a', pres([owned, other])), { statusCode: 404 })
})

test('allows catalog and owned exercise references and manual exercises', async () => {
  let calls = 0
  const db = { async query(_sql, args) {
    calls++
    assert.deepEqual(args, [[owned], 'trainer-a'])
    return { rows: [{ id: owned }] }
  } }
  await validateExerciseReferences(db, 'trainer-a', pres([owned, owned, null]))
  assert.equal(calls, 1)
})

test('rejects foreign template and unlinked student', async () => {
  const db = { async query(sql, args) {
    assert.match(sql, /trainer_id = \$[12]/)
    assert.ok(args.includes('trainer-a'))
    return { rowCount: 0 }
  } }
  await assert.rejects(validateTemplateReference(db, 'trainer-a', other), { statusCode: 404 })
  await assert.rejects(requireActiveLink(db, 'trainer-a', 'student-b'), { statusCode: 404 })
})

test('former student workouts require active link for trainer access', async () => {
  const db = { async query(sql, args) {
    assert.match(sql, /EXISTS \(SELECT 1 FROM atlas_trainer_students/)
    assert.deepEqual(args, ['workout-a', 'trainer-a'])
    return { rows: [] }
  } }
  assert.equal(await loadOwnedWorkout(db, 'workout-a', 'trainer-a'), null)
})

test('copy denies unrelated student before reading availability', async () => {
  let calls = 0
  const pool = { async query(sql) {
    calls++
    if (calls === 1) return { rows: [{ id: 'w', student_id: 'student-a' }] }
    assert.match(sql, /FROM atlas_trainer_students/)
    return { rowCount: 0 }
  } }
  const invoke = routeHarness(registerWorkoutCopyRoutes, pool, 'post', '/atlas-api/workouts/:id/copy')
  const result = await invoke({ params: { id: 'w' }, body: { studentId: 'student-b' }, atlasUser: { id: 'trainer-a' } })
  assert.equal(result.status, 404)
  assert.equal(calls, 2)
})

test('rejects out-of-range series without inserting a log', async () => {
  let calls = 0
  const pool = { async query(sql, args) {
    calls++
    assert.match(sql, /ws.student_id = \$2/)
    assert.deepEqual(args, ['session-a','student-a','exercise-a'])
    return { rowCount: 1, rows: [{ sets: 3 }] }
  } }
  const invoke = routeHarness(registerSessionRoutes, pool, 'put', '/atlas-api/sessions/:sessionId/exercises/:exerciseId/sets/:setNumber')
  const result = await invoke({ params: { sessionId: 'session-a', exerciseId: 'exercise-a', setNumber: '4' }, atlasUser: { id: 'student-a' } })
  assert.equal(result.status, 400)
  assert.equal(calls, 1)
})

test('completion counts only valid sets in the specified prescription', async () => {
  let calls = 0
  const pool = { async query(sql, args) {
    calls++
    if (calls === 1) return { rows: [{ workout_id: 'w', prescription_id: 'p' }] }
    if (calls === 2) return { rows: [{ sets: 3 }] }
    assert.match(sql, /sl.set_number BETWEEN 1 AND e.sets/)
    assert.deepEqual(args, ['s','w','p'])
    return { rows: [{ count: 2 }] }
  } }
  const invoke = routeHarness(registerSessionRoutes, pool, 'post', '/atlas-api/sessions/:id/complete')
  const result = await invoke({ params: { id: 's' }, atlasUser: { id: 'student-a' } })
  assert.equal(result.status, 400)
  assert.equal(calls, 3)
})

test('invite uses row lock and rejects used, expired or self invites', async () => {
  const invite = { trainer_id: 'trainer-a', expires_at: '2030-01-01' }
  const db = { async query(sql, args) {
    assert.match(sql, /FOR UPDATE/)
    assert.deepEqual(args, ['hashed-token'])
    return { rows: [invite] }
  } }
  assert.deepEqual(await lockInvitation(db, 'hashed-token'), invite)
  assert.equal(invitationError(invite, 'student-a', 0), null)
  assert.equal(invitationError(invite, 'trainer-a', 0).status, 400)
  assert.equal(invitationError({ ...invite, accepted_at: '2029-01-01' }, 'student-a', 0).status, 409)
  assert.equal(invitationError(invite, 'student-a', Date.parse('2031-01-01')).status, 410)
})
