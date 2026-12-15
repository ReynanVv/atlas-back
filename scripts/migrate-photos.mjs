// Dry run by default. Never execute --apply against production without an approved backup.
import 'dotenv/config'
import crypto from 'node:crypto'
import pg from 'pg'
import {databaseConfig} from '../src/database-config.js'
import {validateAvatar} from '../src/improvements/avatar.js'
import {normalizeMedia} from '../src/improvements/progress-input.js'
import {storageConfigured,storeAvatar,readStoredAvatar,removeAvatar,storeProgressPhoto,readProgressPhoto,removeProgressPhoto} from '../src/improvements/avatar-storage.js'

const apply=process.argv.includes('--apply')
if(!process.env.DATABASE_URL)throw new Error('Database configuration missing.')
if(apply&&(process.env.ATLAS_PHOTO_MIGRATION_CONFIRM!=='backup-verified'||!storageConfigured()))throw new Error('Requires private bucket and explicit backup verification.')
const db=new pg.Pool(databaseConfig(process.env.DATABASE_URL))
const stats={avatar:{valid:0,migrated:0,skipped:0,conflict:0},progress:{valid:0,migrated:0,skipped:0,conflict:0}}
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex')
const same=(a,b)=>a.length===b.length&&sha(a)===sha(b)
async function avatars(){
  let cursor=null
  while(true){
    const {rows}=await db.query("SELECT id,avatar_url FROM atlas_users WHERE avatar_url LIKE 'data:image/%' AND ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 25",[cursor])
    if(!rows.length)break
    for(const row of rows){
      cursor=row.id
      let data
      try{data=validateAvatar(row.avatar_url)}catch{stats.avatar.skipped++;continue}
      stats.avatar.valid++
      if(!apply)continue
      const [,mime,b64]=data.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/)
      const bytes=Buffer.from(b64,'base64')
      const marker=await storeAvatar(data)
      const uploaded=await readStoredAvatar(marker,mime)
      if(!same(bytes,uploaded))throw new Error('Object verification failed; database not modified for this image.')
      const result=await db.query('UPDATE atlas_users SET avatar_url=$3 WHERE id=$1 AND avatar_url=$2',[row.id,row.avatar_url,marker])
      if(result.rowCount)stats.avatar.migrated++
      else{stats.avatar.conflict++;await removeAvatar(marker).catch(()=>{})}
    }
  }
}
async function progress(){
  let cursor=null
  while(true){
    const {rows}=await db.query("SELECT assessment_id,mime,content FROM atlas_progress_media WHERE kind='photo' AND object_key IS NULL AND ($1::uuid IS NULL OR assessment_id>$1) ORDER BY assessment_id LIMIT 25",[cursor])
    if(!rows.length)break
    for(const row of rows){
      cursor=row.assessment_id
      let media
      try{media=normalizeMedia('data:'+row.mime+';base64,'+row.content.toString('base64'),'photo')}catch{stats.progress.skipped++;continue}
      stats.progress.valid++
      if(!apply)continue
      const marker=await storeProgressPhoto(media.buffer,media.mime)
      if(!same(media.buffer,await readProgressPhoto(marker,media.mime)))throw new Error('Object verification failed; database not modified for this image.')
      const result=await db.query("UPDATE atlas_progress_media SET object_key=$2,object_bytes=$3,content=$4 WHERE assessment_id=$1 AND kind='photo' AND object_key IS NULL AND content=$5 AND mime=$6",[row.assessment_id,marker,media.buffer.length,Buffer.alloc(0),row.content,media.mime])
      if(result.rowCount)stats.progress.migrated++
      else{stats.progress.conflict++;await removeProgressPhoto(marker).catch(()=>{})}
    }
  }
}
try{await avatars();await progress();console.log(JSON.stringify({mode:apply?'apply':'dry-run',...stats}))}
catch{console.error('Photo migration interrupted. Existing unchecked rows are unchanged. Reconcile any orphan objects before retrying.');process.exitCode=1}
finally{await db.end()}
