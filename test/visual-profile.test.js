import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeVisualGender } from '../src/domain/visual-profile.js'
test('visual preference defaults to neutral and supports the three representations',()=>{
  assert.equal(normalizeVisualGender(null),'neutral')
  for(const v of ['neutral','female','male'])assert.equal(normalizeVisualGender(v),v)
})
test('unsupported preferences are rejected without coercion',()=>{
  for(const v of ['other',true,{},''])assert.throws(()=>normalizeVisualGender(v),{statusCode:400})
})
