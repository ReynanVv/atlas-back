const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const denied = message => Object.assign(new Error(message), { statusCode: 404 })

export async function requireActiveLink(db, trainerId, studentId) {
  const linked = await db.query(
    'SELECT 1 FROM atlas_trainer_students WHERE trainer_id = $1 AND student_id = $2',
    [trainerId, studentId]
  )
  if (!linked.rowCount) throw denied('Aluno não vinculado.')
}

export async function validateExerciseReferences(db, trainerId, prescriptions) {
  const ids = [...new Set(prescriptions.flatMap(p => p.exercises || [])
    .map(e => e.exerciseId).filter(id => id != null && id !== '').map(id => String(id).toLowerCase()))]
  if (!ids.length) return
  if (ids.some(id => !uuidPattern.test(id))) throw denied('Exercício não encontrado.')
  const { rows } = await db.query(
    'SELECT id FROM atlas_exercises WHERE id = ANY($1::uuid[]) AND (owner_id IS NULL OR owner_id = $2)',
    [ids, trainerId]
  )
  const allowed = new Set(rows.map(row => String(row.id).toLowerCase()))
  if (ids.some(id => !allowed.has(id))) throw denied('Exercício não encontrado.')
}

export async function validateTemplateReference(db, trainerId, templateId) {
  if (!templateId) return
  if (!uuidPattern.test(String(templateId))) throw denied('Template não encontrado.')
  const result = await db.query(
    'SELECT 1 FROM atlas_workout_templates WHERE id = $1 AND trainer_id = $2',
    [templateId, trainerId]
  )
  if (!result.rowCount) throw denied('Template não encontrado.')
}
