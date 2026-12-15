import {inTransaction} from './access.js'
const enabled=env=>env.ATLAS_PROGRESS_RLS==='true'
export async function setProgressScope(db,actor){
  if(!/^[a-f0-9-]{36}$/i.test(actor?.id)||!['student','trainer'].includes(actor?.role))throw new Error('Invalid progress actor')
  await db.query('SET LOCAL ROLE atlas_progress_runtime')
  await db.query("SELECT set_config('atlas.actor_id',$1,true),set_config('atlas.actor_role',$2,true)",[actor.id,actor.role])
}
export function progressDatabase(pool,actor,env=process.env){
  if(!enabled(env))return pool
  const connect=async()=>{
    const client=await pool.connect()
    return {release:()=>client.release(),query:async(sql,params)=>{
      const result=await client.query(sql,params)
      if(sql==='BEGIN')await setProgressScope(client,actor)
      return result
    }}
  }
  return {connect,query:(sql,params)=>inTransaction({connect},db=>db.query(sql,params))}
}
export async function verifyProgressRls(pool,env=process.env){
  if(!enabled(env))return
  await inTransaction(pool,async db=>{
    await setProgressScope(db,{id:'00000000-0000-0000-0000-000000000000',role:'student'})
    const {rows}=await db.query(`SELECT current_user AS role, count(*)::int AS protected FROM pg_class
      WHERE oid IN ('atlas_progress_assessments'::regclass,'atlas_progress_media'::regclass,'atlas_progress_goals'::regclass)
      AND relrowsecurity AND relowner<>(SELECT oid FROM pg_roles WHERE rolname=current_user)`)
    const row=rows[0]
    if(row?.role!=='atlas_progress_runtime'||row?.protected!==3)throw new Error('Progress RLS not configured')
  })
}
