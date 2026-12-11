import test from 'node:test'
import assert from 'node:assert/strict'
import { catalogId, exerciseCatalog, ensureExerciseCatalog } from '../src/improvements/exercise-catalog.js'
import { normalizePrescription, overallWorkoutStatus, unionPrescriptionDays } from '../src/improvements/shared.js'

test('normalizePrescription keeps arbitrary names and validates exercises', () => {
  const result = normalizePrescription({
    name: 'Mobilidade',
    scheduledDays: [6, 2],
    estimatedMinutes: 25,
    exercises: [{ name: 'Alongamento', sets: 2, reps: 10 }],
  })
  assert.equal(result.name, 'Mobilidade')
  assert.deepEqual(result.scheduledDays, [2, 6])
  assert.equal(result.exercises[0].name, 'Alongamento')
})

test('unionPrescriptionDays combines a free number of prescriptions', () => {
  assert.deepEqual(unionPrescriptionDays([
    { scheduledDays: [1, 3] },
    { scheduledDays: [2, 3, 5] },
  ]), [1, 2, 3, 5])
})

test('overallWorkoutStatus prioritizes pending work', () => {
  assert.equal(overallWorkoutStatus([{ status: 'Realizado' }, { status: 'Pendente' }]), 'Pendente')
  assert.equal(overallWorkoutStatus([{ status: 'Realizado' }, { status: 'Realizado' }]), 'Realizado')
})

test('Atlas catalog contains unique stable UUIDs and original Portuguese descriptions', () => {
  assert.ok(exerciseCatalog.length >= 30)
  assert.equal(new Set(exerciseCatalog.map(ex => ex.id)).size, exerciseCatalog.length)
  assert.equal(new Set(exerciseCatalog.map(ex => ex.slug)).size, exerciseCatalog.length)
  for (const ex of exerciseCatalog) {
    assert.match(ex.id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
    assert.equal(ex.id, catalogId(ex.slug))
    assert.ok(ex.name && ex.description && ex.category && ex.equipment && ex.primaryMuscles.length)
  }
})

test('catalog seeding writes only shared rows and does not overwrite existing media', async () => {
  const calls = []
  await ensureExerciseCatalog({ query: async (sql, params) => { calls.push({ sql, params }) } })
  assert.equal(calls.length, exerciseCatalog.length + 1)
  for (const call of calls.slice(1)) {
    assert.match(call.sql, /VALUES \(\$1, NULL/)
    assert.match(call.sql, /ON CONFLICT \(id\) DO UPDATE/)
    assert.equal(call.params.length, 13)
    assert.deepEqual(JSON.parse(call.params[12]), exerciseCatalog.find(ex => ex.id === call.params[0]).imageVariants || {})
    assert.ok(call.sql.includes('EXCLUDED.image_variants || atlas_exercises.image_variants'))
    assert.match(call.sql, /COALESCE\(atlas_exercises.video_url/)
  }
})
