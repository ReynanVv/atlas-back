import { inTransaction, routeError } from './access.js'
import crypto from 'node:crypto'

function sessionError(res, status, error) {
  return res.status(status).json({ error })
}

export function registerSessionRoutes({ app, pool, atlasRequireAuth, atlasRole }) {
  app.post('/atlas-api/workouts/:id/start', atlasRequireAuth, atlasRole('student'), async (req, res, next) => {
    try {
      const result = await inTransaction(pool, async client => {
        const { rows: workoutRows } = await client.query(
          'SELECT id FROM atlas_workouts WHERE id = $1 AND student_id = $2 FOR UPDATE',
          [req.params.id, req.atlasUser.id]
        )
        if (!workoutRows[0]) throw routeError(404, 'Treino não encontrado.')
        const { rows: prescriptions } = await client.query(
          'SELECT id FROM atlas_workout_prescriptions WHERE workout_id = $1 ORDER BY position',
          [req.params.id]
        )
        if (!prescriptions.length) throw routeError(400, 'Este treino não possui prescrições.')
        let prescriptionId = String(req.body?.prescriptionId || '').trim()
        if (!prescriptionId && prescriptions.length === 1) prescriptionId = prescriptions[0].id
        if (!prescriptionId) throw routeError(400, 'Selecione a prescrição que deseja executar.')
        if (!prescriptions.some(item => item.id === prescriptionId)) throw routeError(404, 'Prescrição não encontrada neste treino.')
        const { rows: openSessions } = await client.query(
          `SELECT id, prescription_id AS "prescriptionId", started_at AS "startedAt"
           FROM atlas_workout_sessions WHERE workout_id = $1 AND student_id = $2
             AND prescription_id = $3 AND completed_at IS NULL ORDER BY started_at DESC LIMIT 1`,
          [req.params.id, req.atlasUser.id, prescriptionId]
        )
        if (openSessions[0]) return { status: 200, session: openSessions[0] }
        const { rows } = await client.query(
          `INSERT INTO atlas_workout_sessions (id, workout_id, prescription_id, student_id)
           VALUES ($1, $2, $3, $4)
           RETURNING id, prescription_id AS "prescriptionId", started_at AS "startedAt", completed_at AS "completedAt"`,
          [crypto.randomUUID(), req.params.id, prescriptionId, req.atlasUser.id]
        )
        return { status: 201, session: rows[0] }
      })
      res.status(result.status).json(result.session)
    } catch (error) { if (error.statusCode) return sessionError(res, error.statusCode, error.message); next(error) }
  })

  app.get('/atlas-api/sessions/:id', atlasRequireAuth, atlasRole('student'), async (req, res, next) => {
    try {
      const { rows: sessions } = await pool.query(
        `SELECT ws.id, ws.workout_id AS "workoutId",
                ws.prescription_id AS "prescriptionId",
                ws.started_at AS "startedAt", ws.completed_at AS "completedAt",
                ws.notes, w.name AS "workoutName",
                p.name AS "prescriptionName",
                p.estimated_minutes AS "estimatedMinutes"
         FROM atlas_workout_sessions ws
         JOIN atlas_workouts w ON w.id = ws.workout_id
         LEFT JOIN atlas_workout_prescriptions p ON p.id = ws.prescription_id
         WHERE ws.id = $1 AND ws.student_id = $2`,
        [req.params.id, req.atlasUser.id]
      )
      if (!sessions[0]) return sessionError(res, 404, 'Execução não encontrada.')

      const { rows: exercises } = await pool.query(
        `SELECT e.id, e.exercise_id AS "exerciseId", e.name, e.sets, e.reps,
                e.suggested_weight::float8 AS "suggestedWeight",
                (
                  SELECT sl.weight::float8
                  FROM atlas_set_logs sl
                  JOIN atlas_workout_sessions ws2 ON ws2.id = sl.session_id
                  JOIN atlas_workout_exercises e2 ON e2.id = sl.exercise_id
                     AND e2.workout_id = ws2.workout_id AND e2.prescription_id = ws2.prescription_id
                     AND sl.set_number BETWEEN 1 AND e2.sets
                  WHERE ws2.student_id = $3
                    AND sl.completed = TRUE
                    AND sl.weight > 0
                    AND (
                      e2.id = e.id
                      OR (e.exercise_id IS NOT NULL AND e2.exercise_id = e.exercise_id)
                      OR LOWER(TRIM(e2.name)) = LOWER(TRIM(e.name))
                    )
                  ORDER BY COALESCE(ws2.completed_at, ws2.started_at) DESC, sl.set_number DESC
                  LIMIT 1
                ) AS "lastWeight",
                e.rest_seconds AS "restSeconds", e.notes,
                e.video_url AS "videoUrl", e.position,
                c.image_url AS "imageUrl", c.image_end_url AS "imageEndUrl", c.image_variants AS "imageVariants"
         FROM atlas_workout_exercises e
         JOIN atlas_workouts w ON w.id=e.workout_id AND w.student_id=$3
         LEFT JOIN atlas_exercises c ON c.id=e.exercise_id AND (c.owner_id IS NULL OR c.owner_id=w.trainer_id)
         WHERE e.workout_id = $1 AND e.prescription_id = $2
         ORDER BY e.position`,
        [sessions[0].workoutId, sessions[0].prescriptionId, req.atlasUser.id]
      )
      const { rows: logs } = await pool.query(
        `SELECT id, exercise_id AS "exerciseId", set_number AS "setNumber",
                reps, weight::float8 AS weight, completed, notes
         FROM atlas_set_logs
         WHERE session_id = $1
         ORDER BY exercise_id, set_number`,
        [req.params.id]
      )
      res.json({ ...sessions[0], exercises, logs })
    } catch (error) { next(error) }
  })

  app.put('/atlas-api/sessions/:sessionId/exercises/:exerciseId/sets/:setNumber', atlasRequireAuth, atlasRole('student'), async (req, res, next) => {
    try {
      const setNumber = Number(req.params.setNumber)
      const reps = Number(req.body?.reps ?? 0)
      const weight = Number(req.body?.weight ?? 0)
      const notes = String(req.body?.notes || '').trim().slice(0, 300)
      if (!Number.isInteger(setNumber) || setNumber < 1 || setNumber > 32767 ||
          !Number.isInteger(reps) || reps < 0 || reps > 32767 ||
          !Number.isFinite(weight) || weight < 0 || weight > 999999.99) {
        return sessionError(res, 400, 'Número de série, repetições ou carga inválidos.')
      }
      const log = await inTransaction(pool, async client => {
        const { rows } = await client.query(
          `SELECT e.sets FROM atlas_workout_sessions ws
           JOIN atlas_workout_exercises e
             ON e.workout_id = ws.workout_id AND e.prescription_id = ws.prescription_id
           WHERE ws.id = $1 AND ws.student_id = $2 AND e.id = $3
             AND ws.completed_at IS NULL FOR UPDATE OF ws`,
          [req.params.sessionId, req.atlasUser.id, req.params.exerciseId]
        )
        if (!rows[0]) throw routeError(404, 'Série ou execução não encontrada.')
        if (setNumber > rows[0].sets) throw routeError(400, 'Série fora da quantidade prescrita.')
        const result = await client.query(
          `INSERT INTO atlas_set_logs
             (id, session_id, exercise_id, set_number, reps, weight, completed, notes)
           VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7)
           ON CONFLICT (session_id, exercise_id, set_number)
           DO UPDATE SET reps = EXCLUDED.reps, weight = EXCLUDED.weight, completed = TRUE, notes = EXCLUDED.notes
           RETURNING id, exercise_id AS "exerciseId", set_number AS "setNumber", reps, weight::float8 AS weight, completed, notes`,
          [crypto.randomUUID(), req.params.sessionId, req.params.exerciseId, setNumber, reps, weight, notes]
        )
        return result.rows[0]
      })
      res.json(log)
    } catch (error) { if (error.statusCode) return sessionError(res, error.statusCode, error.message); next(error) }
  })

  app.post('/atlas-api/sessions/:id/complete', atlasRequireAuth, atlasRole('student'), async (req, res, next) => {
    try {
      const session = await inTransaction(pool, async client => {
        const { rows } = await client.query(
          `SELECT id, workout_id, prescription_id FROM atlas_workout_sessions
           WHERE id = $1 AND student_id = $2 AND completed_at IS NULL FOR UPDATE`,
          [req.params.id, req.atlasUser.id]
        )
        if (!rows[0]) throw routeError(404, 'Execução aberta não encontrada.')
        const { rows: counts } = await client.query(
          `SELECT e.id, e.sets, COUNT(l.id)::int AS completed
           FROM atlas_workout_exercises e
           LEFT JOIN atlas_set_logs l ON l.exercise_id = e.id AND l.session_id = $1
             AND l.completed = TRUE AND l.set_number BETWEEN 1 AND e.sets
           WHERE e.workout_id = $2 AND e.prescription_id = $3 GROUP BY e.id, e.sets`,
          [req.params.id, rows[0].workout_id, rows[0].prescription_id]
        )
        const requiredSets = counts.reduce((sum, item) => sum + Number(item.sets), 0)
        const completedSets = counts.reduce((sum, item) => sum + Number(item.completed), 0)
        if (!counts.length || counts.some(item => Number(item.completed) !== Number(item.sets))) {
          throw Object.assign(routeError(400, 'Conclua todas as séries antes de finalizar a prescrição.'), { requiredSets, completedSets })
        }
        const notes = String(req.body?.notes || '').trim().slice(0, 1000)
        const result = await client.query(
          `UPDATE atlas_workout_sessions SET completed_at = NOW(), notes = $3
           WHERE id = $1 AND student_id = $2 AND completed_at IS NULL
           RETURNING id, prescription_id AS "prescriptionId", started_at AS "startedAt", completed_at AS "completedAt", notes`,
          [req.params.id, req.atlasUser.id, notes]
        )
        return result.rows[0]
      })
      res.json(session)
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({
        error: error.message, ...(error.requiredSets !== undefined ? { requiredSets: error.requiredSets, completedSets: error.completedSets } : {})
      })
      next(error)
    }
  })
}
