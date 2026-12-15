import { optionalUuid } from './progress-input.js'

export function routeError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode, atlasSafeError: true })
}

export async function inTransaction(pool, work) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export async function assertExerciseAccess(db, trainerId, prescriptions) {
  const ids = [...new Set(prescriptions.flatMap(p => p.exercises)
    .map(e => optionalUuid(e.exerciseId)).filter(Boolean).map(id => id.toLowerCase()))]
  if (!ids.length) return
  const { rows } = await db.query(
    'SELECT id FROM atlas_exercises WHERE id = ANY($1::uuid[]) AND (owner_id IS NULL OR owner_id = $2) FOR KEY SHARE',
    [ids, trainerId]
  )
  const allowed = new Set(rows.map(row => row.id))
  if (ids.some(id => !allowed.has(id))) throw routeError(404, 'Exercício não encontrado.')
}

export async function assertTemplateAccess(db, trainerId, templateId) {
  if (!templateId) return
  const id = optionalUuid(templateId)
  const result = await db.query('SELECT 1 FROM atlas_workout_templates WHERE id = $1 AND trainer_id = $2 FOR KEY SHARE', [id, trainerId])
  if (!result.rowCount) throw routeError(404, 'Template não encontrado.')
}

export async function assertStudentLink(db, trainerId, studentId) {
  optionalUuid(studentId)
  const result = await db.query(
    'SELECT 1 FROM atlas_trainer_students WHERE trainer_id = $1 AND student_id = $2 FOR KEY SHARE',
    [trainerId, studentId]
  )
  if (!result.rowCount) throw routeError(404, 'Aluno não vinculado.')
}
