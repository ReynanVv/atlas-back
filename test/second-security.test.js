import test from 'node:test'
import assert from 'node:assert/strict'
import { validateAvatar } from '../src/improvements/avatar.js'
import { boundedList } from '../src/improvements/shared.js'
import { codeDigest, consumeRegistrationCode } from '../src/auth/email-verification.js'
test('avatar rejects remote URLs, SVG, forged PNG and malformed data',()=>{
  for(const input of ['https://external.example/a.png','data:image/svg+xml;base64,AAAA','data:image/png;base64,QUFBQUFBQUFBQUFB']) assert.throws(()=>validateAvatar(input),{statusCode:400})
})
test('list budget rejects large collections before normalization',()=>assert.throws(()=>boundedList(Array(101).fill({}),100),{statusCode:400}))
test('registration code digest is bound to email and consumed atomically',async()=>{
  assert.notEqual(codeDigest('a@example.com','12345678','secret'),codeDigest('b@example.com','12345678','secret'))
  const db={query:async(sql,args)=>{assert.match(sql,/DELETE FROM atlas_email_codes.*expires_at>NOW\(\)/);assert.equal(args[0],'a@example.com');assert.notEqual(args[1],'12345678');return {rowCount:1}}}
  assert.equal(await consumeRegistrationCode(db,'a@example.com','12345678','secret'),true)
  assert.equal(await consumeRegistrationCode(db,'a@example.com','invalid','secret'),false)
})

import {paginationOffset,pageRows} from '../src/improvements/pagination.js'
test('paginated lists bound responses and advertise the next offset',()=>{
  const headers={}
  assert.deepEqual(pageRows({setHeader:(k,v)=>headers[k]=v},[1,2,3],0,2),[1,2])
  assert.equal(headers['X-Atlas-Next-Offset'],'2')
  assert.equal(paginationOffset('-5'),0)
})
