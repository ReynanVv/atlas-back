import crypto from 'node:crypto'
import { authBudget } from '../auth/email-verification.js'
import { storeAvatar, removeAvatar, registerAvatarRoute } from './avatar-storage.js'
import { cleanText } from './shared.js'
import { normalizeVisualGender } from '../domain/visual-profile.js'

async function profilesFor(pool, userId, fallbackRole) {
  await pool.query(
    `INSERT INTO atlas_user_profiles (id, user_id, profile)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, profile) DO NOTHING`,
    [crypto.randomUUID(), userId, fallbackRole]
  )
  const { rows } = await pool.query(
    'SELECT profile FROM atlas_user_profiles WHERE user_id = $1 ORDER BY profile',
    [userId]
  )
  return rows.map((row) => row.profile)
}

export function registerProfileRoutes({ app, pool, atlasRequireAuth, atlasRole }) {
  registerAvatarRoute({app,pool,atlasRequireAuth})
  app.get('/atlas-api/me', atlasRequireAuth, async (req, res, next) => {
    try {
      const profiles = await profilesFor(pool, req.atlasUser.id, req.atlasUser.role)
      const { rows } = await pool.query(
        `SELECT avatar_url AS "avatarUrl", trainer_public AS "trainerPublic", visual_gender AS "visualGender"
         FROM atlas_users WHERE id = $1`,
        [req.atlasUser.id]
      )
      res.json({
        user: {
          ...req.atlasUser,
          avatarUrl: rows[0]?.avatarUrl || null,
          trainerPublic: Boolean(rows[0]?.trainerPublic),
          visualGender: rows[0]?.visualGender || 'neutral',
          profiles,
        },
      })
    } catch (error) { next(error) }
  })

  app.patch('/atlas-api/me', atlasRequireAuth, async (req, res, next) => {
    try {
      const name = req.body?.name == null
        ? req.atlasUser.name
        : cleanText(req.body.name, 'Nome', true, 120)
      const avatarInput = req.body?.avatarUrl
      if (req.body?.trainerPublic !== undefined && typeof req.body.trainerPublic !== 'boolean') return res.status(400).json({error:'Visibilidade inválida.'})
      const trainerPublic = req.body?.trainerPublic === undefined
        ? undefined
        : Boolean(req.body.trainerPublic)

      const visualGender = req.body?.visualGender === undefined ? undefined : normalizeVisualGender(req.body.visualGender)

      const { rows: currentRows } = await pool.query(
        'SELECT avatar_url, trainer_public, visual_gender FROM atlas_users WHERE id = $1',
        [req.atlasUser.id]
      )
      const current = currentRows[0] || {}
      if (avatarInput !== undefined && !await authBudget(pool,'avatar:'+req.atlasUser.id,10,3600)) return res.status(429).json({error:'Aguarde antes de alterar a foto novamente.'})
      const avatarUrl = avatarInput === undefined ? undefined : await storeAvatar(avatarInput)
      const { rows } = await pool.query(
        `UPDATE atlas_users
         SET name = $2, avatar_url = $3, trainer_public = $4, visual_gender = COALESCE($5, visual_gender)
         WHERE id = $1
         RETURNING id, name, email, avatar_url AS "avatarUrl",
                   trainer_public AS "trainerPublic", visual_gender AS "visualGender"`,
        [
          req.atlasUser.id,
          name,
          avatarUrl === undefined ? current.avatar_url : avatarUrl,
          trainerPublic === undefined ? current.trainer_public : trainerPublic,
          visualGender ?? null,
        ]
      )
      if (avatarUrl !== undefined && current.avatar_url !== avatarUrl) await removeAvatar(current.avatar_url).catch(()=>{})
      const profiles = await profilesFor(pool, req.atlasUser.id, req.atlasUser.role)
      res.json({ user: { ...rows[0], role: req.atlasUser.role, profiles } })
    } catch (error) {
      if(error.atlasSafeError)return res.status(error.statusCode).json({error:error.message})
      next(error)
    }
  })

  app.get('/atlas-api/trainers/public', atlasRequireAuth, atlasRole('student'), async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT u.id, u.name, u.avatar_url AS "avatarUrl",
                EXISTS (
                  SELECT 1 FROM atlas_trainer_students ts
                  WHERE ts.trainer_id = u.id AND ts.student_id = $1
                ) AS linked,
                COALESCE((
                  SELECT lr.status
                  FROM atlas_trainer_link_requests lr
                  WHERE lr.trainer_id = u.id AND lr.student_id = $1
                  ORDER BY lr.created_at DESC
                  LIMIT 1
                ), '') AS "requestStatus",
                COALESCE((
                  SELECT ROUND(AVG(rv.rating)::numeric, 2)::float8
                  FROM atlas_trainer_reviews rv
                  WHERE rv.trainer_id = u.id
                ), 0) AS "ratingAverage",
                (
                  SELECT COUNT(*)::int
                  FROM atlas_trainer_reviews rv
                  WHERE rv.trainer_id = u.id
                ) AS "ratingCount"
         FROM atlas_users u
         WHERE u.trainer_public = TRUE
           AND u.id <> $1
           AND (
             u.role = 'trainer'
             OR EXISTS (
               SELECT 1 FROM atlas_user_profiles p
               WHERE p.user_id = u.id AND p.profile = 'trainer'
             )
           )
         ORDER BY linked DESC, u.name, u.id LIMIT 100 OFFSET $2`,
        [req.atlasUser.id, Math.min(100000, Math.max(0, Number.parseInt(req.query?.offset,10)||0))]
      )
      res.json(rows)
    } catch (error) { next(error) }
  })

  app.get('/atlas-api/trainers/linked', atlasRequireAuth, atlasRole('student'), async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT u.id, u.name, u.email, u.avatar_url AS "avatarUrl",
                u.trainer_public AS "trainerPublic",
                TRUE AS linked,
                ts.linked_at AS "linkedAt",
                (
                  SELECT COUNT(*)::int
                  FROM atlas_workouts w
                  WHERE w.trainer_id = u.id AND w.student_id = $1
                ) AS "workoutCount",
                COALESCE((
                  SELECT ROUND(AVG(rv.rating)::numeric, 2)::float8
                  FROM atlas_trainer_reviews rv
                  WHERE rv.trainer_id = u.id
                ), 0) AS "ratingAverage",
                (
                  SELECT COUNT(*)::int
                  FROM atlas_trainer_reviews rv
                  WHERE rv.trainer_id = u.id
                ) AS "ratingCount"
         FROM atlas_trainer_students ts
         JOIN atlas_users u ON u.id = ts.trainer_id
         WHERE ts.student_id = $1
         ORDER BY ts.linked_at DESC, u.name`,
        [req.atlasUser.id]
      )
      res.json(rows)
    } catch (error) { next(error) }
  })

  app.post('/atlas-api/trainers/:id/link', atlasRequireAuth, atlasRole('student'), async (_req, res) => {
    res.status(410).json({
      error: 'O vínculo direto com perfil público foi desativado. Envie uma solicitação ao treinador.',
    })
  })

  app.delete('/atlas-api/trainer/students/:id', atlasRequireAuth, atlasRole('trainer'), async (req, res, next) => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')

      const { rows } = await client.query(
        `DELETE FROM atlas_trainer_students
         WHERE trainer_id = $1 AND student_id = $2
         RETURNING id`,
        [req.atlasUser.id, req.params.id]
      )
      if (!rows[0]) {
        await client.query('ROLLBACK')
        return res.status(404).json({ error: 'Aluno não está vinculado a você.' })
      }

      await client.query('UPDATE atlas_progress_assessments SET shared_trainer_id=NULL WHERE student_id=$1 AND shared_trainer_id=$2',[req.params.id,req.atlasUser.id])
      await client.query('UPDATE atlas_progress_goals SET trainer_id=NULL WHERE student_id=$1 AND created_by=$1 AND trainer_id=$2',[req.params.id,req.atlasUser.id])
      await client.query(
        `INSERT INTO atlas_notifications
          (id, user_id, type, title, body, reference_id, occurrence_key)
         VALUES ($1, $2, 'trainer_unlinked', 'Vínculo encerrado', $3, $4, $5)
         ON CONFLICT (user_id, type, reference_id, occurrence_key) DO NOTHING`,
        [
          crypto.randomUUID(),
          req.params.id,
          `${req.atlasUser.name} encerrou o vínculo de acompanhamento. Seu histórico de treinos continua salvo no Atlas.`,
          req.atlasUser.id,
          rows[0].id,
        ]
      )

      await client.query('COMMIT')
      res.json({
        studentId: req.params.id,
        unlinked: true,
        dataPreserved: true,
      })
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      next(error)
    } finally {
      client.release()
    }
  })

  app.post('/atlas-api/trainer/students/:id/remind-workout', atlasRequireAuth, atlasRole('trainer'), async (req, res, next) => {
    try {
      const linked = await pool.query(
        'SELECT 1 FROM atlas_trainer_students WHERE trainer_id = $1 AND student_id = $2',
        [req.atlasUser.id, req.params.id]
      )
      if (!linked.rowCount) return res.status(404).json({ error: 'Aluno não vinculado.' })

      const { rows } = await pool.query(
        `SELECT w.id, w.name
         FROM atlas_workouts w
         WHERE w.trainer_id = $1 AND w.student_id = $2
         ORDER BY w.created_at DESC
         LIMIT 1`,
        [req.atlasUser.id, req.params.id]
      )
      if (!rows[0]) return res.status(400).json({ error: 'Este aluno ainda não possui treino prescrito.' })

      const occurrenceKey = new Date().toISOString().slice(0, 10)
      const result = await pool.query(
        `INSERT INTO atlas_notifications
          (id, user_id, type, title, body, reference_id, occurrence_key)
         VALUES ($1, $2, 'workout_reminder', 'Treino pendente', $3, $4, $5)
         ON CONFLICT (user_id, type, reference_id, occurrence_key) DO NOTHING
         RETURNING id`,
        [crypto.randomUUID(), req.params.id, `Seu treinador lembrou você do treino ${rows[0].name}.`, rows[0].id, occurrenceKey]
      )
      res.json({ sent: Boolean(result.rowCount), workoutId: rows[0].id })
    } catch (error) { next(error) }
  })
}
