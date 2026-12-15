import test from 'node:test'
import assert from 'node:assert/strict'
import { assertExerciseAccess, assertTemplateAccess } from '../src/improvements/access.js'
import { registerWorkoutCopyRoutes } from '../src/improvements/workout-copy-routes.js'
import { registerWorkoutRoutes } from '../src/improvements/workout-routes.js'
import { registerSessionRoutes } from '../src/improvements/session-routes.js'
import { registerAtlasExtraRoutes } from '../atlas-extra.js'
import { lockInvitationByToken, consumeInvitation } from '../src/auth/invitations.js'
import { normalizeExerciseVideo, withExerciseVideoQuota, MAX_TRAINER_VIDEO_BYTES } from '../src/improvements/exercise-video.js'
import { databaseConfig } from '../src/database-config.js'

const id = '10000000-0000-4000-8000-000000000001'
const other = '10000000-0000-4000-8000-000000000002'
const one = data => ({rows:[data],rowCount:1})
const empty = {rows:[],rowCount:0}
const prescription = exerciseId => [{exercises:[{exerciseId}]}]

function harness(register, query) {
  const handlers = new Map(), calls = []
  const db = { async query(sql, params) {
    calls.push({sql,params})
    if (['BEGIN','COMMIT','ROLLBACK'].includes(sql)) return empty
    return query(sql,params)
  }, release() {} }
  const app = Object.fromEntries(['get','post','put','patch','delete'].map(method=>[method,(path,...fns)=>handlers.set(method+' '+path,fns.at(-1))]))
  register({app,pool:{...db,connect:async()=>db},atlasRequireAuth:()=>{},atlasRole:()=>()=>{}})
  return {calls, async invoke(route, props={}) {
    let status=200, body
    const res={status(code){status=code;return this},json(val){body=val;return this},setHeader(){},send(val){body=val;return this}}
    await handlers.get(route)({atlasUser:{id,role:'trainer'},params:{id:other},body:{},...props},res,error=>{throw error})
    return {status,body}
  }}
}

test('exercise references require global or owned catalog rows, and deduplicate IDs', async () => {
  let calls=0
  const db={query:async(sql,args)=>{calls++;assert.match(sql,/owner_id IS NULL OR owner_id = \$2/);assert.deepEqual(args,[[other],id]);return empty}}
  await assert.rejects(assertExerciseAccess(db,id,[...prescription(other),...prescription(other)]),e=>e.statusCode===404)
  assert.equal(calls,1)
  await assertExerciseAccess({query:async()=>one({id:other})},id,prescription(other))
  await assertExerciseAccess({query:()=>assert.fail('manual exercise needs no lookup')},id,prescription(null))
  await assert.rejects(assertExerciseAccess(db,id,prescription('invalid')),e=>e.statusCode===400)
})

test('template references require ownership even with full prescription payload', async () => {
  const h=harness(registerWorkoutRoutes,(sql,args)=>{
    assert.match(sql,/atlas_workout_templates WHERE id = \$1 AND trainer_id = \$2/)
    assert.deepEqual(args,[other,id]);return empty
  })
  const res=await h.invoke('post /atlas-api/workouts',{body:{studentId:other,templateId:other,name:'Treino',prescriptions:[{name:'A',scheduledDays:[1],exercises:[{name:'X'}]}]}})
  assert.equal(res.status,404)
  assert.equal(h.calls.at(-1).sql,'ROLLBACK')
  assert.ok(!h.calls.some(c=>c.sql.includes('INSERT INTO atlas_workouts')))
  await assert.rejects(assertTemplateAccess({query:async()=>empty},id,other),e=>e.statusCode===404)
})

test('copy checks relationship before availability or source payload', async () => {
  const h=harness(registerWorkoutCopyRoutes,sql=>{
    if(sql.includes('FROM atlas_workouts w'))return one({id:other,student_id:id})
    if(sql.includes('atlas_trainer_students'))return empty
    assert.fail('unrelated student must not be queried: '+sql)
  })
  const res=await h.invoke('post /atlas-api/workouts/:id/copy',{body:{studentId:other}})
  assert.equal(res.status,404)
  assert.ok(!h.calls.some(c=>c.sql.includes('atlas_availability')))
})

test('video authorization requires private item owner to match prescribing trainer', async () => {
  const h=harness(registerAtlasExtraRoutes,(sql,args)=>{
    assert.match(sql,/e.owner_id IS NULL OR e.owner_id = w.trainer_id/)
    assert.deepEqual(args,[other,id]);return empty
  })
  assert.equal((await h.invoke('get /atlas-api/exercises/:id/video')).status,404)
})

test('set log rejects series beyond prescription and rolls back', async () => {
  const h=harness(registerSessionRoutes,sql=>{
    assert.match(sql,/FOR UPDATE OF ws/)
    return one({sets:2})
  })
  const res=await h.invoke('put /atlas-api/sessions/:sessionId/exercises/:exerciseId/sets/:setNumber',{params:{sessionId:other,exerciseId:id,setNumber:'3'},body:{reps:10,weight:10}})
  assert.equal(res.status,400)
  assert.equal(h.calls.at(-1).sql,'ROLLBACK')
  assert.ok(!h.calls.some(c=>c.sql.includes('INSERT INTO atlas_set_logs')))
})

test('completion checks each exercise and ignores excess set numbers', async () => {
  const h=harness(registerSessionRoutes,sql=>{
    if(sql.includes('FROM atlas_workout_sessions')) {assert.match(sql,/FOR UPDATE/);return one({id:other,workout_id:id,prescription_id:id})}
    assert.match(sql,/l.set_number BETWEEN 1 AND e.sets/)
    return {rows:[{sets:3,completed:2},{sets:2,completed:2}]}
  })
  const res=await h.invoke('post /atlas-api/sessions/:id/complete')
  assert.equal(res.status,400)
  assert.equal(res.body.requiredSets,5)
  assert.equal(res.body.completedSets,4)
  assert.ok(!h.calls.some(c=>c.sql.includes('UPDATE atlas_workout_sessions')))
})

test('start acquires workout lock before reading prescriptions or open sessions', async () => {
  const h=harness(registerSessionRoutes,sql=>{
    if(sql.startsWith('SELECT id FROM atlas_workouts')) {assert.match(sql,/FOR UPDATE/);return one({id:other})}
    if(sql.includes('atlas_workout_prescriptions'))return one({id})
    if(sql.includes('atlas_workout_sessions'))return one({id:other})
    assert.fail(sql)
  })
  assert.equal((await h.invoke('post /atlas-api/workouts/:id/start')).status,200)
  assert.equal(h.calls[0].sql,'BEGIN')
  assert.equal(h.calls.at(-1).sql,'COMMIT')
})

test('edit locks workout before checking for prior sessions', async () => {
  const h=harness(registerWorkoutRoutes,sql=>{
    if(sql.includes('FROM atlas_workouts w')){assert.match(sql,/FOR UPDATE OF w/);return one({id:other})}
    assert.match(sql,/COUNT\(\*\).*atlas_workout_sessions/);return one({count:1})
  })
  assert.equal((await h.invoke('patch /atlas-api/workouts/:id')).status,409)
  assert.equal(h.calls.at(-1).sql,'ROLLBACK')
})

test('invitation lookup locks row and consume requires unused unexpired invite',async()=>{
  const db={query:async(sql)=>{assert.match(sql,/FOR UPDATE/);return one({id:other,accepted_at:new Date()})}}
  await assert.rejects(lockInvitationByToken(db,'hash'),e=>e.statusCode===409)
  await assert.rejects(consumeInvitation({query:async(sql,args)=>{
    assert.match(sql,/accepted_at IS NULL AND \(expires_at IS NULL OR expires_at > NOW\(\)\)/)
    assert.deepEqual(args,[other,'student@example.test']);return empty
  }},other,'student@example.test'),e=>e.statusCode===409)
})

test('video signatures, MIME, payload size and quota are checked',async()=>{
  const video=Buffer.concat([Buffer.from([0,0,0,12]),Buffer.from('ftypmp42')])
  assert.deepEqual(normalizeExerciseVideo(video.toString('base64'),'video/mp4','x.mp4').data,video)
  assert.throws(()=>normalizeExerciseVideo(Buffer.from('not a real video').toString('base64'),'video/mp4'),e=>e.statusCode===400)
  assert.throws(()=>normalizeExerciseVideo(video.toString('base64'),'video/html'),e=>e.statusCode===400)
  const calls=[]
  const client={query:async sql=>{calls.push(sql);return one({bytes:MAX_TRAINER_VIDEO_BYTES})},release(){}}
  await assert.rejects(withExerciseVideoQuota({connect:async()=>client},id,video,()=>assert.fail('quota exceeded')),e=>e.statusCode===400)
  assert.match(calls[1],/FOR UPDATE/)
  assert.equal(calls.at(-1),'ROLLBACK')
})

test('database TLS cannot be downgraded by a public Render URL query parameter',()=>{
  const publicUrl='postgres://u:p@dpg-x.virginia-postgres.render.com/db?sslmode=require'
  const result=databaseConfig(publicUrl,{})
  assert.equal(result.ssl.rejectUnauthorized,true)
  assert.equal(new URL(result.connectionString).searchParams.has('sslmode'),false)
  assert.throws(()=>databaseConfig(publicUrl,{DATABASE_SSL_MODE:'disable'}))
  assert.equal(databaseConfig('postgres://u:p@dpg-x-a/db',{}).ssl,false)
})
