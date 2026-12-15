import test from 'node:test'
import assert from 'node:assert/strict'
import { emailConfigured,deliverCode } from '../src/auth/email-verification.js'

const env={ATLAS_EMAIL_PROVIDER:'brevo',ATLAS_BREVO_API_KEY:'test-only-not-a-real-key',ATLAS_EMAIL_FROM:'atlas@example.test'}

test('Brevo requires key and a plain sender email',()=>{
  assert.equal(emailConfigured(env),true)
  assert.equal(emailConfigured({...env,ATLAS_BREVO_API_KEY:''}),false)
  assert.equal(emailConfigured({...env,ATLAS_EMAIL_FROM:'Atlas <atlas@example.test>'}),false)
})

test('Brevo sends a code only via its HTTPS transactional API',async()=>{
  let requestCount=0
  await deliverCode('recipient@example.test','00123456',env,async(url,options)=>{
    requestCount++
    assert.equal(url,'https://api.brevo.com/v3/smtp/email')
    assert.equal(options.method,'POST')
    assert.equal(options.headers['api-key'],env.ATLAS_BREVO_API_KEY)
    assert.equal(options.redirect,'error')
    assert.ok(options.signal instanceof AbortSignal)
    const body=JSON.parse(options.body)
    assert.deepEqual(body.sender,{name:'Atlas',email:'atlas@example.test'})
    assert.deepEqual(body.to,[{email:'recipient@example.test'}])
    assert.match(body.textContent,/00123456/)
    assert.equal(body.htmlContent,undefined)
    return {ok:true}
  })
  assert.equal(requestCount,1)
})

test('Brevo non-success fails without returning provider data or key',async()=>{
  await assert.rejects(deliverCode('recipient@example.test','00123456',env,async()=>({ok:false,status:401})),/Não foi possível enviar o código/)
  await assert.rejects(deliverCode('recipient@example.test','00123456',{...env,ATLAS_BREVO_API_KEY:''},async()=>{throw Error('must not call')}),/Envio de e-mail indisponível/)
})
