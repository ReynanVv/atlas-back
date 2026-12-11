import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeAssessment, normalizeMedia, optionalDate, normalizeGoal } from '../src/improvements/progress-input.js'
import { registerProgressRecordsRoutes } from '../src/improvements/progress-records-routes.js'
test('assessment is private by default and rejects invalid measurements',()=>{
  const a=normalizeAssessment({weight:'72.5',measuredOn:'2026-12-10'})
  assert.equal(a.weight,72.5);assert.equal(a.waist,null);assert.equal(a.trainerId,null)
  assert.throws(()=>normalizeAssessment({weight:-1}),{statusCode:400})
  assert.throws(()=>optionalDate('2026-02-30'),{statusCode:400})
})
test('media validates bounded format, signature and type',()=>{
  assert.throws(()=>normalizeMedia('data:image/svg+xml;base64,PHN2Zz4=','photo'),{statusCode:400})
  assert.throws(()=>normalizeMedia('data:image/png;base64,YQ==','photo'),{statusCode:400})
  const bytes=Buffer.from([137,80,78,71,13,10,26,10,0])
  const m=normalizeMedia('data:image/png;base64,'+bytes.toString('base64'),'photo')
  assert.equal(m.mime,'image/png')
  assert.throws(()=>normalizeMedia('data:image/png;base64,'+bytes.toString('base64'),'video'),{statusCode:400})
})
test('goals require a meaningful target, optional date and default privacy',()=>{
  assert.equal(normalizeGoal({title:'Supino',target:'45 kg x 10'}).trainerId,null)
  assert.throws(()=>normalizeGoal({title:'Supino',target:''}),{statusCode:400})
})
test('trainer cannot retrieve assessments for an unrelated student',async()=>{
  let route,calls=0
  const app={get(p,...h){if(p.endsWith(':id/assessments'))route=h.at(-1)},post(){},patch(){},delete(){}}
  registerProgressRecordsRoutes({app,pool:{async query(){calls++;return {rowCount:0}}},atlasRequireAuth(){},atlasRole:()=>()=>{}})
  const res={status(n){this.code=n;return this},json(v){this.body=v}}
  await route({params:{id:'student-b'},atlasUser:{id:'trainer-a'}},res,e=>{throw e})
  assert.equal(res.code,404);assert.equal(calls,1)
})
test('media query independently requires explicit share and active relationship',async()=>{
  let route
  const app={get(p,...h){if(p.endsWith('/media/:kind'))route=h.at(-1)},post(){},patch(){},delete(){}}
  const pool={async query(sql,args){assert.match(sql,/a.shared_trainer_id=\$3 AND EXISTS/);assert.match(sql,/a.student_id=\$3/);assert.deepEqual(args,['record','photo','trainer-b','trainer']);return {rowCount:0}}}
  registerProgressRecordsRoutes({app,pool,atlasRequireAuth(){},atlasRole:()=>()=>{}})
  const res={status(n){this.code=n;return this},json(v){this.body=v}}
  await route({params:{id:'record',kind:'photo'},atlasUser:{id:'trainer-b',role:'trainer'}},res,e=>{throw e})
  assert.equal(res.code,404)
})
