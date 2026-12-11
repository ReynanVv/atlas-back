import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateAnalytics, periodDays } from '../src/domain/analytics.js'
import { registerAnalyticsRoutes } from '../src/improvements/analytics-routes.js'
const now=new Date('2026-12-10T15:00:00Z')
const sessions=[{id:'a',prescriptionId:'p',startedAt:'2026-12-02T12:00:00Z',completedAt:'2026-12-02T13:00:00Z'},{id:'b',prescriptionId:'p',startedAt:'2026-12-09T12:00:00Z',completedAt:'2026-12-09T13:00:00Z'}]
const rows=[{sessionId:'a',catalogId:'x',name:'Supino',weight:40,reps:10,targetReps:10,targetWeight:40,primaryMuscles:['Peitoral']},{sessionId:'b',catalogId:'x',name:'Supino',weight:50,reps:10,targetReps:10,targetWeight:45,primaryMuscles:['Peitoral']}]
test('compares same exercise and reps, totals volume, dates and muscles',()=>{
  const a=calculateAnalytics(sessions,rows,[{id:'p',days:[3],createdAt:'2026-12-01T12:00:00Z'}],30,now)
  assert.equal(a.exercises[0].progression,25)
  assert.equal(a.summary.volume,900)
  assert.equal(a.summary.adherence,100)
  assert.equal(a.summary.averageMinutes,60)
  assert.equal(a.summary.records,1)
  assert.equal(a.muscles[0].primary,2)
})
test('does not compare different rep counts or different manual exercises',()=>{
  const a=calculateAnalytics(sessions,[{...rows[0],catalogId:null,exerciseInstanceId:'1'},{...rows[1],catalogId:null,exerciseInstanceId:'2'}],[],30,now)
  assert.equal(a.exercises.length,2)
  assert.equal(a.summary.comparable,0)
  assert.equal(a.summary.adherence,null)
  const b=calculateAnalytics(sessions,[rows[0],{...rows[1],reps:8}],[],30,now)
  assert.equal(b.exercises[0].progression,null)
})
test('period is bounded and empty data produces no fabricated rates',()=>{
  assert.equal(periodDays(1000),30)
  const a=calculateAnalytics([],[],[],7,now)
  assert.equal(a.calendar.length,7)
  assert.equal(a.summary.repCompliance,null)
  assert.equal(a.summary.adherence,null)
})
test('trainer analytics rejects an unrelated student before loading data',async()=>{
  let handler,calls=0
  const app={get(path,...handlers){if(path.includes(':id/analytics'))handler=handlers.at(-1)},put(){}}
  registerAnalyticsRoutes({app,pool:{async query(){calls++;return {rowCount:0}}},atlasRequireAuth(){},atlasRole:()=>()=>{}})
  const res={status(n){this.code=n;return this},json(v){this.body=v}}
  await handler({atlasUser:{id:'trainer-a'},params:{id:'student-b'},query:{}},res,e=>{throw e})
  assert.equal(res.code,404);assert.equal(calls,1)
})

test('historical personal record is not replaced by a weaker period mark',()=>{
  const a=calculateAnalytics(sessions,rows,[],30,now,[{exerciseKey:'catalog:x',maxWeight:60}])
  assert.equal(a.exercises[0].recordWeight,60)
  assert.equal(a.exercises[0].periodRecordWeight,50)
  assert.equal(a.summary.records,0)
  assert.ok(a.weekly.some(w=>w.sessions===0))
})
