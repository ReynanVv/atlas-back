import { calculateAnalytics, periodDays } from '../domain/analytics.js'

export async function ensureAnalyticsSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS atlas_session_feedback (
      session_id UUID PRIMARY KEY REFERENCES atlas_workout_sessions(id) ON DELETE CASCADE,
      feeling TEXT CHECK (feeling IN ('tired','normal','ready')),
      load_feedback TEXT CHECK (load_feedback IN ('light','adequate','hard')),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)
}

async function scopedData(pool, studentId, trainerId, days) {
  // Every query scopes independently, including the active relationship.
  const scope = `($1::uuid IS NULL OR w.student_id=$1)
    AND ($2::uuid IS NULL OR (w.trainer_id=$2 AND EXISTS (
      SELECT 1 FROM atlas_trainer_students ts WHERE ts.trainer_id=$2 AND ts.student_id=w.student_id)))`
  const args=[studentId,trainerId,days]
  const [sessions,sets,plans,records]=await Promise.all([
    pool.query(`SELECT s.id,s.student_id AS "studentId",s.prescription_id AS "prescriptionId",
      s.started_at AS "startedAt",s.completed_at AS "completedAt",s.notes,w.name AS "workoutName",
      f.feeling,f.load_feedback AS "loadFeedback"
      FROM atlas_workout_sessions s JOIN atlas_workouts w ON w.id=s.workout_id AND w.student_id=s.student_id
      LEFT JOIN atlas_session_feedback f ON f.session_id=s.id
      WHERE ${scope} AND s.completed_at IS NOT NULL
      AND s.completed_at>=NOW()-($3::int+1)*INTERVAL '1 day'
      ORDER BY s.completed_at`,args),
    pool.query(`SELECT s.id AS "sessionId",s.student_id AS "studentId",e.id AS "exerciseInstanceId",
      e.exercise_id AS "catalogId",e.name,e.suggested_weight::float8 AS "targetWeight",e.reps AS "targetReps",
      l.weight::float8 AS weight,l.reps,l.set_number AS "setNumber",l.notes,
      COALESCE(c.primary_muscles,'{}') AS "primaryMuscles",COALESCE(c.secondary_muscles,'{}') AS "secondaryMuscles"
      FROM atlas_set_logs l JOIN atlas_workout_sessions s ON s.id=l.session_id
      JOIN atlas_workouts w ON w.id=s.workout_id AND w.student_id=s.student_id
      JOIN atlas_workout_exercises e ON e.id=l.exercise_id AND e.workout_id=w.id AND e.prescription_id=s.prescription_id
      LEFT JOIN atlas_exercises c ON c.id=e.exercise_id AND (c.owner_id IS NULL OR c.owner_id=w.trainer_id)
      WHERE ${scope} AND s.completed_at IS NOT NULL
      AND s.completed_at>=NOW()-($3::int+1)*INTERVAL '1 day'
      AND l.completed=TRUE AND l.set_number BETWEEN 1 AND e.sets`,args),
    pool.query(`SELECT p.id,w.student_id AS "studentId",p.scheduled_days AS days,
      GREATEST(w.created_at,p.created_at) AS "createdAt"
      FROM atlas_workout_prescriptions p JOIN atlas_workouts w ON w.id=p.workout_id
      WHERE ${scope}`,args.slice(0,2)),
    pool.query(`SELECT s.student_id AS "studentId",
      CASE WHEN e.exercise_id IS NOT NULL THEN 'catalog:'||e.exercise_id::text ELSE 'manual:'||e.id::text END AS "exerciseKey",
      MAX(l.weight)::float8 AS "maxWeight"
      FROM atlas_set_logs l JOIN atlas_workout_sessions s ON s.id=l.session_id
      JOIN atlas_workouts w ON w.id=s.workout_id AND w.student_id=s.student_id
      JOIN atlas_workout_exercises e ON e.id=l.exercise_id AND e.workout_id=w.id AND e.prescription_id=s.prescription_id
      WHERE ${scope} AND s.completed_at IS NOT NULL AND l.completed=TRUE AND l.set_number BETWEEN 1 AND e.sets
      AND s.completed_at < (((NOW() AT TIME ZONE 'America/Fortaleza')::date-($3::int-1))::timestamp AT TIME ZONE 'America/Fortaleza')
      GROUP BY s.student_id,2`,args)
  ])
  return {sessions:sessions.rows,sets:sets.rows,plans:plans.rows,records:records.rows}
}

export function registerAnalyticsRoutes({app,pool,atlasRequireAuth,atlasRole}) {
  app.get('/atlas-api/analytics/me',atlasRequireAuth,atlasRole('student'),async(req,res,next)=>{
    try{
      const days=periodDays(req.query.days)
      const data=await scopedData(pool,req.atlasUser.id,null,days)
      res.json(calculateAnalytics(data.sessions,data.sets,data.plans,days,new Date(),data.records))
    }catch(error){next(error)}
  })
  app.get('/atlas-api/trainer/students/:id/analytics',atlasRequireAuth,atlasRole('trainer'),async(req,res,next)=>{
    try{
      const linked=await pool.query('SELECT 1 FROM atlas_trainer_students WHERE trainer_id=$1 AND student_id=$2',[req.atlasUser.id,req.params.id])
      if(!linked.rowCount)return res.status(404).json({error:'Aluno não vinculado.'})
      const days=periodDays(req.query.days)
      const data=await scopedData(pool,req.params.id,req.atlasUser.id,days)
      res.json(calculateAnalytics(data.sessions,data.sets,data.plans,days,new Date(),data.records))
    }catch(error){next(error)}
  })
  app.get('/atlas-api/trainer/analytics',atlasRequireAuth,atlasRole('trainer'),async(req,res,next)=>{
    try{
      const days=periodDays(req.query.days)
      const [students,data]=await Promise.all([
        pool.query(`SELECT u.id,u.name FROM atlas_trainer_students ts JOIN atlas_users u ON u.id=ts.student_id WHERE ts.trainer_id=$1 ORDER BY u.name`,[req.atlasUser.id]),
        scopedData(pool,null,req.atlasUser.id,days)
      ])
      const index=items=>{const m=new Map();for(const item of items){if(!m.has(item.studentId))m.set(item.studentId,[]);m.get(item.studentId).push(item)}return m}
      const sessions=index(data.sessions),sets=index(data.sets),plans=index(data.plans),records=index(data.records)
      const result=students.rows.map(st=>{
        const a=calculateAnalytics(sessions.get(st.id)||[],sets.get(st.id)||[],plans.get(st.id)||[],days,new Date(),records.get(st.id)||[])
        return {...st,summary:a.summary,alerts:a.alerts.slice(0,5)}
      })
      res.json({days,students:result})
    }catch(error){next(error)}
  })
  app.get('/atlas-api/sessions/:id/previous-performance',atlasRequireAuth,atlasRole('student'),async(req,res,next)=>{
    try{
      const {rows}=await pool.query(`SELECT e.id AS "exerciseId",prior.weight::float8 AS weight,prior.reps,
        prior.set_number AS "setNumber",prior.completed_at AS "completedAt"
        FROM atlas_workout_sessions current_session
        JOIN atlas_workout_exercises e ON e.workout_id=current_session.workout_id AND e.prescription_id=current_session.prescription_id
        JOIN LATERAL (
          SELECT l.weight,l.reps,l.set_number,s.completed_at FROM atlas_workout_sessions s
          JOIN atlas_set_logs l ON l.session_id=s.id AND l.completed=TRUE
          JOIN atlas_workout_exercises ex ON ex.id=l.exercise_id AND ex.workout_id=s.workout_id AND ex.prescription_id=s.prescription_id
          WHERE s.student_id=current_session.student_id AND s.id<>current_session.id AND s.completed_at IS NOT NULL
          AND s.completed_at<=current_session.started_at AND l.set_number BETWEEN 1 AND ex.sets
          AND (ex.id=e.id OR (e.exercise_id IS NOT NULL AND ex.exercise_id=e.exercise_id))
          ORDER BY s.completed_at DESC,l.set_number DESC LIMIT 1
        ) prior ON TRUE WHERE current_session.id=$1 AND current_session.student_id=$2`,[req.params.id,req.atlasUser.id])
      res.json(rows)
    }catch(e){next(e)}
  })
  app.get('/atlas-api/sessions/:id/feedback',atlasRequireAuth,atlasRole('student'),async(req,res,next)=>{
    try{
      const {rows}=await pool.query(`SELECT f.feeling,f.load_feedback AS "loadFeedback" FROM atlas_workout_sessions s
        LEFT JOIN atlas_session_feedback f ON f.session_id=s.id WHERE s.id=$1 AND s.student_id=$2`,[req.params.id,req.atlasUser.id])
      if(!rows.length)return res.status(404).json({error:'Sessão não encontrada.'})
      res.json(rows[0])
    }catch(e){next(e)}
  })
  app.put('/atlas-api/sessions/:id/feedback',atlasRequireAuth,atlasRole('student'),async(req,res,next)=>{
    try{
      const feeling=req.body?.feeling||null,loadFeedback=req.body?.loadFeedback||null
      if((feeling&&!['tired','normal','ready'].includes(feeling))||(loadFeedback&&!['light','adequate','hard'].includes(loadFeedback)))return res.status(400).json({error:'Feedback inválido.'})
      const result=await pool.query(`INSERT INTO atlas_session_feedback(session_id,feeling,load_feedback)
        SELECT id,$3,$4 FROM atlas_workout_sessions WHERE id=$1 AND student_id=$2 AND completed_at IS NULL
        ON CONFLICT(session_id) DO UPDATE SET feeling=EXCLUDED.feeling,load_feedback=EXCLUDED.load_feedback,updated_at=NOW()
        RETURNING session_id`,[req.params.id,req.atlasUser.id,feeling,loadFeedback])
      if(!result.rowCount)return res.status(404).json({error:'Sessão aberta não encontrada.'})
      res.json({ok:true})
    }catch(error){next(error)}
  })
}
