import crypto from 'node:crypto'
import {inTransaction,routeError} from '../improvements/access.js'
import {authBudget} from './email-verification.js'

const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function base32(buffer){
  let bits=0,value=0,result=''
  for(const byte of buffer){value=(value<<8)|byte;bits+=8;while(bits>=5){result+=alphabet[(value>>>(bits-5))&31];bits-=5}}
  if(bits)result+=alphabet[(value<<(5-bits))&31]
  return result
}
const keyFor=secret=>crypto.createHash('sha256').update('atlas-mfa-v1:'+secret).digest()
export function sealSecret(bytes,secret,userId){
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',keyFor(secret),iv)
  cipher.setAAD(Buffer.from(userId))
  return Buffer.concat([iv,cipher.update(bytes),cipher.final(),cipher.getAuthTag()]).toString('base64url')
}
export function openSecret(value,secret,userId){
  const data=Buffer.from(value,'base64url')
  const decipher=crypto.createDecipheriv('aes-256-gcm',keyFor(secret),data.subarray(0,12))
  decipher.setAAD(Buffer.from(userId));decipher.setAuthTag(data.subarray(-16))
  return Buffer.concat([decipher.update(data.subarray(12,-16)),decipher.final()])
}
export function totpAt(bytes,step){
  const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(step))
  const mac=crypto.createHmac('sha1',bytes).update(counter).digest()
  return String((mac.readUInt32BE(mac.at(-1)&15)&0x7fffffff)%1000000).padStart(6,'0')
}
export function matchTotp(bytes,code,last=-1,now=Date.now()){
  if(typeof code!=='string'||!/^\d{6}$/.test(code))return null
  const step=Math.floor(now/30000)
  for(const candidate of [step,step-1,step+1]){
    if(candidate<=Number(last))continue
    if(crypto.timingSafeEqual(Buffer.from(code),Buffer.from(totpAt(bytes,candidate))))return candidate
  }
  return null
}
const backupDigest=(secret,userId,code)=>crypto.createHmac('sha256',keyFor(secret)).update(userId+':'+code).digest('hex')
export async function ensureMfaSchema(db){
  await db.query(`ALTER TABLE atlas_users ADD COLUMN IF NOT EXISTS mfa_secret TEXT;
    ALTER TABLE atlas_users ADD COLUMN IF NOT EXISTS mfa_pending TEXT;
    ALTER TABLE atlas_users ADD COLUMN IF NOT EXISTS mfa_pending_until TIMESTAMPTZ;
    ALTER TABLE atlas_users ADD COLUMN IF NOT EXISTS mfa_last_step BIGINT NOT NULL DEFAULT -1;
    CREATE TABLE IF NOT EXISTS atlas_mfa_recovery (
      user_id UUID NOT NULL REFERENCES atlas_users(id) ON DELETE CASCADE,
      digest TEXT NOT NULL, PRIMARY KEY(user_id,digest)
    );`)
}
// Caller MUST hold a row lock on atlas_users, commit alongside session issuance.
export async function verifyLoginFactor(db,user,code,secret){
  if(!user.mfa_secret)return 'ok'
  if(typeof code!=='string'||!code.trim())return 'required'
  const input=code.trim().toUpperCase().replace(/-/g,'')
  if(/^\d{6}$/.test(input)){
    const step=matchTotp(openSecret(user.mfa_secret,secret,user.id),input,user.mfa_last_step)
    if(step===null)return 'invalid'
    await db.query('UPDATE atlas_users SET mfa_last_step=$2 WHERE id=$1',[user.id,step])
    return 'ok'
  }
  if(!/^[A-F0-9]{20}$/.test(input))return 'invalid'
  const consumed=await db.query('DELETE FROM atlas_mfa_recovery WHERE user_id=$1 AND digest=$2',[user.id,backupDigest(secret,user.id,input)])
  return consumed.rowCount===1?'ok':'invalid'
}
export function registerMfaRoutes({app,pool,atlasRequireAuth,secret}){
  const recent=req=>Date.now()-new Date(req.atlasUser.sessionCreatedAt).getTime()<10*60*1000
  const checkRecent=(req,res)=>{if(!recent(req)){res.status(403).json({error:'Entre novamente na conta para modificar a autenticação em duas etapas.'});return false}return true}
  const handle=fn=>async(req,res,next)=>{try{await fn(req,res)}catch(e){next(e)}}
  app.get('/atlas-api/auth/mfa',atlasRequireAuth,handle(async(req,res)=>{
    const {rows}=await pool.query('SELECT mfa_secret IS NOT NULL AS enabled FROM atlas_users WHERE id=$1',[req.atlasUser.id])
    res.json({enabled:Boolean(rows[0]?.enabled),recent:recent(req)})
  }))
  app.post('/atlas-api/auth/mfa/setup',atlasRequireAuth,handle(async(req,res)=>{
    if(!checkRecent(req,res))return
    if(!await authBudget(pool,'mfa-setup:'+req.atlasUser.id,5,900))throw routeError(429,'Aguarde para tentar novamente.')
    const bytes=crypto.randomBytes(20),id=req.atlasUser.id
    const {rowCount}=await pool.query(`UPDATE atlas_users SET mfa_pending=$2,mfa_pending_until=NOW()+INTERVAL '10 minutes'
       WHERE id=$1 AND mfa_secret IS NULL`,[id,sealSecret(bytes,secret,id)])
    if(!rowCount)throw routeError(409,'A autenticação em duas etapas já está ativa.')
    const manualKey=base32(bytes)
    res.json({manualKey,uri:'otpauth://totp/Atlas:'+encodeURIComponent(req.atlasUser.email)+'?secret='+manualKey+'&issuer=Atlas&digits=6&period=30'})
  }))
  app.post('/atlas-api/auth/mfa/confirm',atlasRequireAuth,handle(async(req,res)=>{
    if(!checkRecent(req,res))return
    const id=req.atlasUser.id
    if(!await authBudget(pool,'mfa-confirm:'+id,8,900))throw routeError(429,'Muitas tentativas.')
    const codes=await inTransaction(pool,async db=>{
      const {rows}=await db.query('SELECT id,mfa_secret,mfa_pending,mfa_pending_until FROM atlas_users WHERE id=$1 FOR UPDATE',[id])
      const u=rows[0]
      if(!u||u.mfa_secret||!u.mfa_pending||new Date(u.mfa_pending_until)<=new Date())throw routeError(400,'Configuração expirada. Comece novamente.')
      const step=matchTotp(openSecret(u.mfa_pending,secret,id),req.body?.code)
      if(step===null)throw routeError(400,'Código incorreto.')
      const codes=Array.from({length:10},()=>crypto.randomBytes(10).toString('hex').toUpperCase())
      await db.query('DELETE FROM atlas_mfa_recovery WHERE user_id=$1',[id])
      for(const code of codes)await db.query('INSERT INTO atlas_mfa_recovery(user_id,digest) VALUES($1,$2)',[id,backupDigest(secret,id,code)])
      await db.query('UPDATE atlas_users SET mfa_secret=mfa_pending,mfa_pending=NULL,mfa_pending_until=NULL,mfa_last_step=$2 WHERE id=$1',[id,step])
      await db.query('DELETE FROM atlas_sessions WHERE user_id=$1 AND token_hash<>$2',[id,req.atlasTokenHash])
      return codes
    })
    res.json({enabled:true,recoveryCodes:codes})
  }))
  app.post('/atlas-api/auth/mfa/disable',atlasRequireAuth,handle(async(req,res)=>{
    if(!checkRecent(req,res))return
    const id=req.atlasUser.id
    if(!await authBudget(pool,'mfa-disable:'+id,8,900))throw routeError(429,'Muitas tentativas.')
    await inTransaction(pool,async db=>{
      const {rows}=await db.query('SELECT id,mfa_secret,mfa_last_step FROM atlas_users WHERE id=$1 FOR UPDATE',[id])
      if(!rows[0]?.mfa_secret||await verifyLoginFactor(db,rows[0],req.body?.code,secret)!=='ok')throw routeError(400,'Código incorreto.')
      await db.query('DELETE FROM atlas_mfa_recovery WHERE user_id=$1',[id])
      await db.query('UPDATE atlas_users SET mfa_secret=NULL,mfa_pending=NULL,mfa_pending_until=NULL,mfa_last_step=-1 WHERE id=$1',[id])
      await db.query('DELETE FROM atlas_sessions WHERE user_id=$1 AND token_hash<>$2',[id,req.atlasTokenHash])
    })
    res.json({enabled:false})
  }))
}
