import crypto from 'node:crypto'
import {progressDatabase} from './progress-db.js'
import {storeProgressPhoto,readProgressPhoto,removeProgressPhoto} from './avatar-storage.js'
import {inTransaction} from './access.js'
import { normalizeAssessment,normalizeMedia,normalizeGoal,optionalUuid,MEASURES } from './progress-input.js'

const linkedSql='SELECT 1 FROM atlas_trainer_students WHERE trainer_id=$1 AND student_id=$2'
async function linked(db,trainer,student){return Boolean((await db.query(linkedSql,[trainer,student])).rowCount)}
const notLinked=res=>res.status(404).json({error:'Aluno ou professor não vinculado.'})
const fail=(error,res,next)=>error?.statusCode?res.status(error.statusCode).json({error:error.message}):next(error)
const assessmentSelect=`SELECT a.id,a.measured_on::text AS "measuredOn",a.weight::float8,a.waist::float8,a.hips::float8,
  a.chest::float8,a.arm::float8,a.thigh::float8,a.notes,a.shared_trainer_id AS "trainerId",
  EXISTS(SELECT 1 FROM atlas_progress_media m WHERE m.assessment_id=a.id AND m.kind='photo') AS "hasPhoto",
  EXISTS(SELECT 1 FROM atlas_progress_media m WHERE m.assessment_id=a.id AND m.kind='video') AS "hasVideo"
  FROM atlas_progress_assessments a`
const goalSelect=`SELECT g.id,g.title,g.target,g.due_on::text AS "dueOn",g.completed,g.created_by AS "createdBy",
  g.trainer_id AS "trainerId",g.created_at AS "createdAt" FROM atlas_progress_goals g`
const activeScope=`AND EXISTS(SELECT 1 FROM atlas_trainer_students ts WHERE ts.trainer_id=$2 AND ts.student_id=$1)`
export function registerProgressRecordsRoutes({app,pool,atlasRequireAuth,atlasRole}){
  const student=atlasRole('student'),trainer=atlasRole('trainer')
  const scoped=req=>progressDatabase(pool,req.atlasUser)
  app.get('/atlas-api/progress/assessments',atlasRequireAuth,student,async(req,res,next)=>{
    try{res.json((await scoped(req).query(assessmentSelect+' WHERE a.student_id=$1 ORDER BY a.measured_on DESC,a.created_at DESC LIMIT 180',[req.atlasUser.id])).rows)}
    catch(e){next(e)}
  })
  app.get('/atlas-api/trainer/students/:id/assessments',atlasRequireAuth,trainer,async(req,res,next)=>{
    try{
      if(!await linked(scoped(req),req.atlasUser.id,req.params.id))return notLinked(res)
      res.json((await scoped(req).query(assessmentSelect+' WHERE a.student_id=$1 AND a.shared_trainer_id=$2 '+activeScope+' ORDER BY a.measured_on DESC,a.created_at DESC LIMIT 180',[req.params.id,req.atlasUser.id])).rows)
    }catch(e){next(e)}
  })
  app.post('/atlas-api/progress/assessments',atlasRequireAuth,student,async(req,res,next)=>{
    let client, storedKey, commitStarted=false
    try{
      const a=normalizeAssessment(req.body)
      const media=[normalizeMedia(req.body?.photo,'photo'),normalizeMedia(req.body?.video,'video')].filter(Boolean)
      if(!MEASURES.some(k=>a[k]!=null)&&!a.notes&&!media.length)return res.status(400).json({error:'Adicione uma medida, observação ou arquivo.'})
      client=await scoped(req).connect()
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['progress:'+req.atlasUser.id])
      if(a.trainerId&&!await linked(client,a.trainerId,req.atlasUser.id)){
        await client.query('ROLLBACK');return notLinked(res)
      }
      const quota=(await client.query(`SELECT COUNT(DISTINCT a.id)::int AS entries,COALESCE(SUM(COALESCE(m.object_bytes,octet_length(m.content))),0)::float8 AS bytes
        FROM atlas_progress_assessments a LEFT JOIN atlas_progress_media m ON m.assessment_id=a.id WHERE a.student_id=$1`,[req.atlasUser.id])).rows[0]
      if(quota.entries>=180||quota.bytes+media.reduce((n,m)=>n+m.buffer.length,0)>30*1024*1024){
        await client.query('ROLLBACK');return res.status(400).json({error:'Limite de registros ou arquivos atingido. Remova registros antigos para liberar espaço.'})
      }
      const id=crypto.randomUUID()
      await client.query(`INSERT INTO atlas_progress_assessments(id,student_id,shared_trainer_id,measured_on,weight,waist,hips,chest,arm,thigh,notes)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[id,req.atlasUser.id,a.trainerId,a.measuredOn,...MEASURES.map(k=>a[k]),a.notes])
      for(const m of media){
        if(m.kind==='photo'){
          storedKey=await storeProgressPhoto(m.buffer,m.mime)
          await client.query('INSERT INTO atlas_progress_media(assessment_id,kind,mime,content,object_key,object_bytes) VALUES($1,$2,$3,$4,$5,$6)',[id,m.kind,m.mime,Buffer.alloc(0),storedKey,m.buffer.length])
        }else await client.query('INSERT INTO atlas_progress_media(assessment_id,kind,mime,content) VALUES($1,$2,$3,$4)',[id,m.kind,m.mime,m.buffer])
      }
      commitStarted=true
      await client.query('COMMIT')
      res.status(201).json({id})
    }catch(e){if(client)await client.query('ROLLBACK').catch(()=>{});if(storedKey&&!commitStarted)await removeProgressPhoto(storedKey).catch(()=>{});fail(e,res,next)}finally{client?.release()}
  })
  app.patch('/atlas-api/progress/assessments/:id/share',atlasRequireAuth,student,async(req,res,next)=>{
    try{
      const trainerId=optionalUuid(req.body?.trainerId)
      if(trainerId&&!await linked(scoped(req),trainerId,req.atlasUser.id))return notLinked(res)
      const result=await scoped(req).query(`UPDATE atlas_progress_assessments SET shared_trainer_id=$3 WHERE id=$1 AND student_id=$2
        AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM atlas_trainer_students WHERE trainer_id=$3 AND student_id=$2)) RETURNING id`,[req.params.id,req.atlasUser.id,trainerId])
      if(!result.rowCount)return res.status(404).json({error:'Registro não encontrado.'})
      res.json({ok:true})
    }catch(e){fail(e,res,next)}
  })
  app.delete('/atlas-api/progress/assessments/:id',atlasRequireAuth,student,async(req,res,next)=>{
    try{
      const keys=await inTransaction(scoped(req),async client=>{
        const own=await client.query('SELECT id FROM atlas_progress_assessments WHERE id=$1 AND student_id=$2 FOR UPDATE',[req.params.id,req.atlasUser.id])
        if(!own.rowCount)return null
        const {rows}=await client.query('SELECT object_key FROM atlas_progress_media WHERE assessment_id=$1 AND object_key IS NOT NULL',[req.params.id])
        await client.query('DELETE FROM atlas_progress_assessments WHERE id=$1 AND student_id=$2',[req.params.id,req.atlasUser.id])
        return rows.map(row=>row.object_key)
      })
      if(!keys)return res.status(404).json({error:'Registro não encontrado.'})
      for(const key of keys)await removeProgressPhoto(key).catch(()=>{})
      res.status(204).end()
    }catch(e){next(e)}
  })
  app.get('/atlas-api/progress/assessments/:id/media/:kind',atlasRequireAuth,async(req,res,next)=>{
    try{
      if(!['photo','video'].includes(req.params.kind))return res.status(404).json({error:'Arquivo não encontrado.'})
      const result=await scoped(req).query(`SELECT m.mime,m.content,m.object_key FROM atlas_progress_media m JOIN atlas_progress_assessments a ON a.id=m.assessment_id
        WHERE a.id=$1 AND m.kind=$2 AND (
          ($4='student' AND a.student_id=$3) OR ($4='trainer' AND a.shared_trainer_id=$3 AND EXISTS(
            SELECT 1 FROM atlas_trainer_students ts WHERE ts.student_id=a.student_id AND ts.trainer_id=$3)))`,
        [req.params.id,req.params.kind,req.atlasUser.id,req.atlasUser.role])
      if(!result.rowCount)return res.status(404).json({error:'Arquivo não encontrado.'})
      res.setHeader('Cache-Control','private, no-store')
      res.setHeader('Content-Type',result.rows[0].mime)
      res.setHeader('Content-Disposition','inline')
      res.send(result.rows[0].object_key ? await readProgressPhoto(result.rows[0].object_key,result.rows[0].mime) : result.rows[0].content)
    }catch(e){next(e)}
  })
  app.get('/atlas-api/progress/goals',atlasRequireAuth,student,async(req,res,next)=>{
    try{res.json((await scoped(req).query(goalSelect+' WHERE g.student_id=$1 ORDER BY g.completed,g.created_at DESC LIMIT 100',[req.atlasUser.id])).rows)}catch(e){next(e)}
  })
  app.get('/atlas-api/trainer/students/:id/goals',atlasRequireAuth,trainer,async(req,res,next)=>{
    try{
      if(!await linked(scoped(req),req.atlasUser.id,req.params.id))return notLinked(res)
      res.json((await scoped(req).query(goalSelect+' WHERE g.student_id=$1 AND g.trainer_id=$2 '+activeScope+' ORDER BY g.completed,g.created_at DESC LIMIT 100',[req.params.id,req.atlasUser.id])).rows)
    }catch(e){next(e)}
  })
  const createGoal=asTrainer=>async(req,res,next)=>{
    try{
      const g=normalizeGoal(req.body),user=req.atlasUser.id
      const studentId=asTrainer?req.params.id:user,trainerId=asTrainer?user:g.trainerId
      if(trainerId&&!await linked(scoped(req),trainerId,studentId))return notLinked(res)
      const result=await scoped(req).query(`INSERT INTO atlas_progress_goals(id,student_id,created_by,trainer_id,title,target,due_on)
        SELECT $1,$2,$3,$4,$5,$6,$7 WHERE ($4::uuid IS NULL OR EXISTS(SELECT 1 FROM atlas_trainer_students WHERE trainer_id=$4 AND student_id=$2))
        AND (SELECT COUNT(*) FROM atlas_progress_goals WHERE student_id=$2)<100 RETURNING id`,
        [crypto.randomUUID(),studentId,user,trainerId,g.title,g.target,g.dueOn])
      if(!result.rowCount)return res.status(400).json({error:'Não foi possível criar a meta. Verifique o vínculo e o limite de 100 metas.'})
      res.status(201).json(result.rows[0])
    }catch(e){fail(e,res,next)}
  }
  app.post('/atlas-api/progress/goals',atlasRequireAuth,student,createGoal(false))
  app.post('/atlas-api/trainer/students/:id/goals',atlasRequireAuth,trainer,createGoal(true))
  const goalScope=`id=$1 AND (($3='student' AND student_id=$2) OR ($3='trainer' AND created_by=$2 AND trainer_id=$2 AND EXISTS(
    SELECT 1 FROM atlas_trainer_students ts WHERE ts.trainer_id=$2 AND ts.student_id=atlas_progress_goals.student_id)))`
  app.patch('/atlas-api/progress/goals/:id',atlasRequireAuth,async(req,res,next)=>{
    try{
      if(typeof req.body?.completed!=='boolean')return res.status(400).json({error:'Status inválido.'})
      const result=await scoped(req).query('UPDATE atlas_progress_goals SET completed=$4 WHERE '+goalScope+' RETURNING id',[req.params.id,req.atlasUser.id,req.atlasUser.role,req.body.completed])
      if(!result.rowCount)return res.status(404).json({error:'Meta não encontrada.'})
      res.json({ok:true})
    }catch(e){next(e)}
  })
  app.patch('/atlas-api/progress/goals/:id/share',atlasRequireAuth,student,async(req,res,next)=>{
    try{
      const trainerId=optionalUuid(req.body?.trainerId)
      if(trainerId&&!await linked(scoped(req),trainerId,req.atlasUser.id))return notLinked(res)
      const result=await scoped(req).query(`UPDATE atlas_progress_goals SET trainer_id=$3 WHERE id=$1 AND student_id=$2 AND created_by=$2
        AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM atlas_trainer_students WHERE trainer_id=$3 AND student_id=$2)) RETURNING id`,[req.params.id,req.atlasUser.id,trainerId])
      if(!result.rowCount)return res.status(404).json({error:'Meta não encontrada.'})
      res.json({ok:true})
    }catch(e){fail(e,res,next)}
  })
  app.delete('/atlas-api/progress/goals/:id',atlasRequireAuth,async(req,res,next)=>{
    try{
      const result=await scoped(req).query('DELETE FROM atlas_progress_goals WHERE '+goalScope,[req.params.id,req.atlasUser.id,req.atlasUser.role])
      if(!result.rowCount)return res.status(404).json({error:'Meta não encontrada.'})
      res.status(204).end()
    }catch(e){next(e)}
  })
}
