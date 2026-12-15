import test from 'node:test'
import assert from 'node:assert/strict'
import {base32,sealSecret,openSecret,totpAt,matchTotp,verifyLoginFactor} from '../src/auth/mfa.js'
import {issueSession,readSessionToken,permittedCookieRequest,sessionCookieName} from '../src/auth/session-cookie.js'
import {codeDigest,emailConfigured} from '../src/auth/email-verification.js'
import {progressDatabase} from '../src/improvements/progress-db.js'
const id='10000000-0000-4000-8000-000000000001'
test('TOTP uses RFC 6238 vector, rejects replay and invalid codes',()=>{
  const secret=Buffer.from('12345678901234567890')
  assert.equal(totpAt(secret,1),'287082')
  assert.equal(matchTotp(secret,'287082',-1,59000),1)
  assert.equal(matchTotp(secret,'287082',1,59000),null)
  assert.equal(matchTotp(secret,'000000',-1,59000),null)
  assert.equal(base32(Buffer.from('foo')),'MZXW6')
})
test('MFA secrets are sealed and bound to user identity',()=>{
  const key=Buffer.alloc(20,7),secret='secret material'
  const value=sealSecret(key,secret,id)
  assert.deepEqual(openSecret(value,secret,id),key)
  assert.throws(()=>openSecret(value,secret,'different user'))
  assert.throws(()=>openSecret(value,'wrong secret',id))
})
test('MFA recovery is atomic and only accepts one existing digest',async()=>{
  const user={id,mfa_secret:'sealed',mfa_last_step:-1},seen=new Set()
  const db={query:async(sql,[actor,digest])=>{assert.match(sql,/DELETE FROM atlas_mfa_recovery/);assert.equal(actor,id);if(seen.has(digest))return{rowCount:0};seen.add(digest);return{rowCount:1}}}
  assert.equal(await verifyLoginFactor(db,user,'','secret'),'required')
  assert.equal(await verifyLoginFactor(db,user,'ABCD1234ABCD1234ABCD','secret'),'ok')
  assert.equal(await verifyLoginFactor(db,user,'ABCD1234ABCD1234ABCD','secret'),'invalid')
})
test('HttpOnly mode never returns raw token, excludes bearer and checks unsafe origin',()=>{
  const env={ATLAS_COOKIE_AUTH:'true'},token='a'.repeat(64)
  let args
  const res={cookie:(...a)=>args=a}
  assert.equal(issueSession(res,token,env),'cookie-session')
  assert.equal(args[0],sessionCookieName)
  assert.equal(args[2].httpOnly,true);assert.equal(args[2].secure,true);assert.equal(args[2].sameSite,'strict')
  assert.equal(readSessionToken({headers:{authorization:'Bearer '+token}},env),'')
  assert.equal(readSessionToken({cookies:{[sessionCookieName]:token}},env),token)
  const origins=new Set(['https://app.example.test'])
  assert.equal(permittedCookieRequest({method:'POST',headers:{}},origins,env),false)
  assert.equal(permittedCookieRequest({method:'POST',headers:{origin:'https://evil.example.test'}},origins,env),false)
  assert.equal(permittedCookieRequest({method:'POST',headers:{origin:'https://app.example.test'}},origins,env),true)
})
test('verification codes cannot be interchanged between signup and recovery',()=>{
  assert.notEqual(codeDigest('a@example.test','12345678','secret','register'),codeDigest('a@example.test','12345678','secret','reset'))
  assert.equal(emailConfigured({ATLAS_EMAIL_PROVIDER:'resend',ATLAS_RESEND_API_KEY:'fake',ATLAS_EMAIL_FROM:'noreply@example.test'}),true)
})
test('scoped query uses transaction-local restricted role and qualified actor',async()=>{
  const calls=[]
  const client={query:async(sql,params)=>{calls.push([sql,params]);return{rows:[]}},release:()=>calls.push(['release'])}
  const pool={connect:async()=>client}
  await progressDatabase(pool,{id,role:'student'},{ATLAS_PROGRESS_RLS:'true'}).query('SELECT id FROM atlas_progress_assessments')
  assert.deepEqual(calls.map(x=>x[0]),['BEGIN','SET LOCAL ROLE atlas_progress_runtime',"SELECT set_config('atlas.actor_id',$1,true),set_config('atlas.actor_role',$2,true)",'SELECT id FROM atlas_progress_assessments','COMMIT','release'])
  assert.deepEqual(calls[2][1],[id,'student'])
})
