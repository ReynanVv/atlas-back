import crypto from 'node:crypto'
import { routeError } from './access.js'
import { validateAvatar } from './avatar.js'
const prefix='atlas-avatar:'
const keyPattern=/^[a-f0-9-]{36}$/i

export function storageConfigured(env=process.env) {
  return Boolean(env.ATLAS_S3_BUCKET && env.ATLAS_S3_ACCESS_KEY_ID && env.ATLAS_S3_SECRET_ACCESS_KEY)
}

let cached
async function storage(env=process.env) {
  if(cached) return cached
  const {S3Client,PutObjectCommand,GetObjectCommand,DeleteObjectCommand}=await import('@aws-sdk/client-s3')
  const endpoint=env.ATLAS_S3_ENDPOINT
  if(endpoint && new URL(endpoint).protocol!=='https:') throw new Error('ATLAS_S3_ENDPOINT requires HTTPS')
  const client=new S3Client({region:env.ATLAS_S3_REGION||'auto',endpoint,forcePathStyle:Boolean(endpoint),credentials:{accessKeyId:env.ATLAS_S3_ACCESS_KEY_ID,secretAccessKey:env.ATLAS_S3_SECRET_ACCESS_KEY}})
  cached={client,PutObjectCommand,GetObjectCommand,DeleteObjectCommand,bucket:env.ATLAS_S3_BUCKET}
  return cached
}

export async function storeAvatar(value) {
  const valid=validateAvatar(value)
  if(!valid) return null
  if(!storageConfigured()) throw routeError(503,'Armazenamento de fotos indisponível. Tente novamente mais tarde.')
  const {client,PutObjectCommand,bucket}=await storage()
  const [,mime,data]=valid.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/)
  const id=crypto.randomUUID()
  await client.send(new PutObjectCommand({Bucket:bucket,Key:'avatars/'+id,Body:Buffer.from(data,'base64'),ContentType:mime,CacheControl:'private, no-store'}),{abortSignal:AbortSignal.timeout(10000)})
  return prefix+id
}

export async function removeAvatar(marker) {
  if(!storageConfigured() || !marker?.startsWith(prefix)) return
  const id=marker.slice(prefix.length)
  if(!keyPattern.test(id)) return
  const {client,DeleteObjectCommand,bucket}=await storage()
  await client.send(new DeleteObjectCommand({Bucket:bucket,Key:'avatars/'+id}),{abortSignal:AbortSignal.timeout(10000)})
}

export function registerAvatarRoute({app,pool,atlasRequireAuth}) {
  app.get('/atlas-api/avatars/:id',atlasRequireAuth,async(req,res,next)=>{
    try {
      const id=req.params.id
      if(!keyPattern.test(id) || !storageConfigured()) return res.status(404).end()
      const {rowCount}=await pool.query(`SELECT 1 FROM atlas_users u WHERE u.avatar_url=$1 AND
        (u.id=$2 OR u.trainer_public=TRUE OR EXISTS(SELECT 1 FROM atlas_trainer_students ts WHERE
        (ts.trainer_id=u.id AND ts.student_id=$2) OR (ts.student_id=u.id AND ts.trainer_id=$2)))`,[prefix+id,req.atlasUser.id])
      if(!rowCount) return res.status(404).end()
      const {client,GetObjectCommand,bucket}=await storage()
      const result=await client.send(new GetObjectCommand({Bucket:bucket,Key:'avatars/'+id}),{abortSignal:AbortSignal.timeout(10000)})
      if(!['image/jpeg','image/png','image/webp'].includes(result.ContentType) || !result.ContentLength || result.ContentLength>1024*1024) return res.status(404).end()
      const bytes=await result.Body.transformToByteArray()
      if(bytes.length>1024*1024) return res.status(404).end()
      res.setHeader('Content-Type',result.ContentType)
      res.setHeader('Cache-Control','private, no-store')
      res.send(Buffer.from(bytes))
    }catch(error){next(error)}
  })
}

// Private assessment photos use a distinct object prefix and are streamed only after the
// existing per-assessment ownership / explicit sharing check. No public URL is issued.
export async function storeProgressPhoto(buffer,mime){
  if(!storageConfigured())throw routeError(503,'Armazenamento de fotos indisponível.')
  if(!Buffer.isBuffer(buffer)||buffer.length>2*1024*1024||!['image/jpeg','image/png','image/webp'].includes(mime))throw routeError(400,'Foto inválida.')
  const key='progress-photos/'+crypto.randomUUID()
  const {client,PutObjectCommand,bucket}=await storage()
  await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:buffer,ContentType:mime,CacheControl:'private, no-store'}),{abortSignal:AbortSignal.timeout(10000)})
  return key
}
function isProgressPhotoKey(key){return typeof key==='string'&&key.startsWith('progress-photos/')&&keyPattern.test(key.slice(16))}
export async function readProgressPhoto(key,mime){
  if(!isProgressPhotoKey(key)||!storageConfigured())throw routeError(503,'Foto indisponível.')
  const {client,GetObjectCommand,bucket}=await storage()
  const r=await client.send(new GetObjectCommand({Bucket:bucket,Key:key}),{abortSignal:AbortSignal.timeout(10000)})
  if(r.ContentType!==mime||!r.ContentLength||r.ContentLength>2*1024*1024)throw routeError(503,'Foto indisponível.')
  const bytes=await r.Body.transformToByteArray()
  if(bytes.length>2*1024*1024)throw routeError(503,'Foto indisponível.')
  return Buffer.from(bytes)
}
export async function removeProgressPhoto(key){
  if(!isProgressPhotoKey(key)||!storageConfigured())return
  const {client,DeleteObjectCommand,bucket}=await storage()
  await client.send(new DeleteObjectCommand({Bucket:bucket,Key:key}),{abortSignal:AbortSignal.timeout(10000)})
}

export async function readStoredAvatar(marker,mime){
  if(!storageConfigured()||typeof marker!=='string'||!marker.startsWith(prefix)||!keyPattern.test(marker.slice(prefix.length)))throw routeError(503,'Foto indisponível.')
  const {client,GetObjectCommand,bucket}=await storage()
  const r=await client.send(new GetObjectCommand({Bucket:bucket,Key:'avatars/'+marker.slice(prefix.length)}),{abortSignal:AbortSignal.timeout(10000)})
  if(r.ContentType!==mime||!r.ContentLength||r.ContentLength>1024*1024)throw routeError(503,'Foto indisponível.')
  const bytes=await r.Body.transformToByteArray()
  if(bytes.length>1024*1024)throw routeError(503,'Foto indisponível.')
  return Buffer.from(bytes)
}
