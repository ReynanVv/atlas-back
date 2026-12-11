const DAY = 86400000
const num = x => Number(x) || 0
const round = x => Math.round(x * 100) / 100
export const periodDays = value => [7,30,90,180].includes(Number(value)) ? Number(value) : 30
// Calendar days in Brazil (UTC-3); keep timestamps as ISO for display.
export const dayKey = value => new Date(new Date(value).getTime() - 3 * 3600000).toISOString().slice(0,10)
const dateMs = key => Date.parse(key + 'T00:00:00Z')
const weekKey = key => {
  const d = new Date(dateMs(key))
  return new Date(d.getTime() - ((d.getUTCDay()+6)%7)*DAY).toISOString().slice(0,10)
}
const max = (items, field) => Math.max(0,...items.map(x=>num(x[field])))
const e1rm = s => s.reps>=1 && s.reps<=10 && s.weight>0 ? (s.reps===1?s.weight:round(s.weight*(1+s.reps/30))) : null
const exerciseKey = row => row.catalogId ? 'catalog:'+row.catalogId : 'manual:'+row.exerciseInstanceId

export function calculateAnalytics(sessions, rows, plans, days, now = new Date(), previousRecords = []) {
  const today = dayKey(now)
  const start = new Date(dateMs(today)-(days-1)*DAY).toISOString().slice(0,10)
  const inPeriod = s => dayKey(s.completedAt)>=start && dayKey(s.completedAt)<=today
  const selected = sessions.filter(inPeriod).sort((a,b)=>new Date(a.completedAt)-new Date(b.completedAt))
  const sessionMap = new Map(selected.map(s=>[s.id,s]))
  const sets = rows.filter(r=>sessionMap.has(r.sessionId)).map(r=>({...r,weight:num(r.weight),reps:num(r.reps),targetWeight:num(r.targetWeight),targetReps:num(r.targetReps)}))
  const grouped = new Map(), muscles = new Map(), daily = new Map(), weekly = new Map()
  const pastRecords=new Map(previousRecords.map(r=>[r.exerciseKey,num(r.maxWeight)]))
  for(let d=dateMs(start);d<=dateMs(today);d+=DAY){
    const week=weekKey(new Date(d).toISOString().slice(0,10))
    if(!weekly.has(week))weekly.set(week,{week,sessions:0,volume:0,sets:0})
  }
  for(const s of selected){
    const day = dayKey(s.completedAt), week = weekKey(day)
    daily.set(day,(daily.get(day)||0)+1)
    if(!weekly.has(week))weekly.set(week,{week,sessions:0,volume:0,sets:0})
    weekly.get(week).sessions++
  }
  let totalVolume=0,completedReps=0,metReps=0,metWeight=0,weightedSets=0
  for(const s of sets){
    const key=exerciseKey(s), session=sessionMap.get(s.sessionId), week=weekKey(dayKey(session.completedAt))
    const volume=s.weight*s.reps
    totalVolume+=volume; completedReps+=s.reps
    if(s.reps>=s.targetReps)metReps++
    if(s.targetWeight>0){weightedSets++;if(s.weight>=s.targetWeight)metWeight++}
    weekly.get(week).volume+=volume;weekly.get(week).sets++
    if(!grouped.has(key))grouped.set(key,{id:key,name:s.name,manual:!s.catalogId,points:new Map()})
    const group=grouped.get(key)
    if(!group.points.has(s.sessionId))group.points.set(s.sessionId,{sessionId:s.sessionId,date:session.completedAt,sets:[],volume:0})
    const point=group.points.get(s.sessionId)
    point.sets.push({number:s.setNumber,weight:s.weight,reps:s.reps,targetWeight:s.targetWeight,targetReps:s.targetReps,notes:s.notes||'',instanceId:s.exerciseInstanceId})
    point.volume+=volume
    for(const [kind,labels] of [['primary',s.primaryMuscles],['secondary',s.secondaryMuscles]]){
      for(const label of new Set(labels||[])){
        if(!muscles.has(label))muscles.set(label,{name:label,primary:0,secondary:0})
        muscles.get(label)[kind]++
      }
    }
  }
  const exercises=[...grouped.values()].map(g=>{
    const points=[...g.points.values()].sort((a,b)=>new Date(a.date)-new Date(b.date)).map(p=>{
      p.sets.sort((a,b)=>a.number-b.number)
      const best=[...p.sets].sort((a,b)=>b.weight-a.weight||b.reps-a.reps)[0]
      return {...p,volume:round(p.volume),weight:best.weight,reps:best.reps,estimated1RM:max(p.sets.map(s=>({v:e1rm(s)})),'v')||null}
    })
    const latest=points.at(-1), first=points[0]
    // Compare identical rep counts, never different exercises or equipment.
    const comparable=points.filter(p=>p.sets.some(s=>s.reps===latest.reps && s.reps>0))
    const baseline=comparable[0]
    const baselineWeight=baseline?max(baseline.sets.filter(s=>s.reps===latest.reps),'weight'):null
    const progression=comparable.length>=2&&baselineWeight>0?round((latest.weight/baselineWeight-1)*100):null
    const matching=points.filter(p=>p.sets.some(s=>s.weight===latest.weight && s.reps>0))
    const initialReps=matching.length>=2?max(matching[0].sets.filter(s=>s.weight===latest.weight),'reps'):null
    const repetitionChange=initialReps!=null?latest.reps-initialReps:null
    let record=pastRecords.get(g.id)||0, recordCount=0
    for(const point of points){if(point.weight>record){if(record>0)recordCount++;record=point.weight}}
    const recent=points.slice(-5)
    const plateau=recent.length===5 && recent.every(p=>p.weight===recent[0].weight && p.reps===recent[0].reps)
    const ready=points.length>=3 && points.slice(-3).every(p=>p.sets.every(s=>s.targetWeight>0&&s.weight>=s.targetWeight&&s.reps>=s.targetReps))
    return {id:g.id,name:g.name,manual:g.manual,points,latestWeight:latest.weight,latestReps:latest.reps,firstWeight:first.weight,baselineWeight,progression,repetitionChange,recordWeight:record,periodRecordWeight:max(points,'weight'),recordCount,plateau,ready,estimated1RM:latest.estimated1RM}
  }).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'))
  // Estimate based on current prescription schedules, not historical occurrence snapshots.
  const doneKeys=new Set(selected.map(s=>s.prescriptionId+':'+dayKey(s.startedAt)))
  let planned=0, fulfilled=0
  for(const p of plans){
    for(let d=dateMs(start);d<dateMs(today);d+=DAY){
      const day=new Date(d).toISOString().slice(0,10)
      if(day<dayKey(p.createdAt)||!(p.days||[]).map(Number).includes(new Date(d).getUTCDay()))continue
      planned++
      if(doneKeys.has(p.id+':'+day))fulfilled++
    }
  }
  const durations=selected.map(s=>(new Date(s.completedAt)-new Date(s.startedAt))/60000).filter(x=>x>=0&&Number.isFinite(x))
  const latest=selected.at(-1)
  const currentWeek=weekKey(today)
  let streak=0
  let cursor=dateMs(currentWeek)
  if(!weekly.get(currentWeek)?.sessions)cursor-=7*DAY
  while(weekly.get(new Date(cursor).toISOString().slice(0,10))?.sessions){streak++;cursor-=7*DAY}
  const calendar=Array.from({length:days},(_,i)=>{
    const date=new Date(dateMs(start)+i*DAY).toISOString().slice(0,10)
    return {date,count:daily.get(date)||0}
  })
  return {days,start,end:today,summary:{sessions:selected.length,volume:round(totalVolume),sets:sets.length,reps:completedReps,
    trainingDays:daily.size,weeksConsecutive:streak,averageMinutes:durations.length?round(durations.reduce((a,b)=>a+b,0)/durations.length):null,
    adherence:planned?round(fulfilled/planned*100):null,planned,fulfilled,adherenceEstimated:true,
    repCompliance:sets.length?round(metReps/sets.length*100):null,weightCompliance:weightedSets?round(metWeight/weightedSets*100):null,
    progressing:exercises.filter(e=>e.progression>0||e.repetitionChange>0).length,
    comparable:exercises.filter(e=>e.progression!==null||e.repetitionChange!==null).length,
    records:exercises.reduce((n,e)=>n+e.recordCount,0),lastCompletedAt:latest?.completedAt||null},
    exercises,weekly:[...weekly.values()].sort((a,b)=>a.week.localeCompare(b.week)).map(w=>({...w,volume:round(w.volume)})),
    muscles:[...muscles.values()].sort((a,b)=>b.primary-a.primary||a.name.localeCompare(b.name)),calendar,
    sessions:selected.slice().reverse(),alerts:exercises.flatMap(e=>[
      ...(e.plateau?[{type:'plateau',exercise:e.name}]:[]),
      ...(e.ready?[{type:'review-load',exercise:e.name}]:[])
    ]),latestSession:latest||null}
}
