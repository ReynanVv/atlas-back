import crypto from 'node:crypto'
import { routeError } from '../improvements/access.js'

export async function ensureEmailVerificationSchema(db) {
  await db.query(`ALTER TABLE atlas_users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS atlas_email_codes (
      email TEXT PRIMARY KEY, digest TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), attempts INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS atlas_auth_rate (
      bucket TEXT PRIMARY KEY, expires_at TIMESTAMPTZ NOT NULL, hits INTEGER NOT NULL
    )`)
}
export function codeDigest(email, code, secret, purpose='register') {
  return crypto.createHmac('sha256', secret).update(purpose + ':' + email + ':' + code).digest('hex')
}
export async function authBudget(db, key, max, seconds) {
  const bucket = crypto.createHash('sha256').update(key).digest('hex')
  const { rows } = await db.query(`INSERT INTO atlas_auth_rate(bucket,expires_at,hits)
    VALUES ($1,NOW()+$2*INTERVAL '1 second',1)
    ON CONFLICT(bucket) DO UPDATE SET
      hits=CASE WHEN atlas_auth_rate.expires_at<=NOW() THEN 1 ELSE atlas_auth_rate.hits+1 END,
      expires_at=CASE WHEN atlas_auth_rate.expires_at<=NOW() THEN EXCLUDED.expires_at ELSE atlas_auth_rate.expires_at END
    RETURNING hits`, [bucket, seconds])
  return rows[0].hits <= max
}

export function emailConfigured(env=process.env){
  if(env.ATLAS_EMAIL_PROVIDER==='resend')return Boolean(env.ATLAS_RESEND_API_KEY&&env.ATLAS_EMAIL_FROM)
  if(env.ATLAS_EMAIL_PROVIDER==='brevo')return Boolean(env.ATLAS_BREVO_API_KEY&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(env.ATLAS_EMAIL_FROM||''))
  return Boolean(env.ATLAS_SMTP_HOST&&env.ATLAS_SMTP_USER&&env.ATLAS_SMTP_PASSWORD&&env.ATLAS_EMAIL_FROM)
}
export async function deliverCode(email,code,env,request=fetch) {
  if(env.ATLAS_EMAIL_PROVIDER==='brevo'){
    if(!emailConfigured(env))throw routeError(503,'Envio de e-mail indisponível.')
    const response=await request('https://api.brevo.com/v3/smtp/email',{
      method:'POST',headers:{'api-key':env.ATLAS_BREVO_API_KEY,'Content-Type':'application/json','Accept':'application/json'},
      body:JSON.stringify({sender:{name:'Atlas',email:env.ATLAS_EMAIL_FROM},to:[{email}],subject:'Código de segurança Atlas',textContent:'Seu código de segurança é '+code+'. Expira em 10 minutos. Não compartilhe.'}),
      redirect:'error',signal:AbortSignal.timeout(10000)
    })
    if(!response.ok)throw routeError(503,'Não foi possível enviar o código.')
    return
  }
  if(env.ATLAS_EMAIL_PROVIDER==='resend'){
    const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.ATLAS_RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:env.ATLAS_EMAIL_FROM,to:[email],subject:'Código de segurança Atlas',text:'Seu código de segurança é '+code+'. Expira em 10 minutos. Não compartilhe.'}),signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw routeError(503,'Não foi possível enviar o código.')
    return
  }
  const {default:nodemailer}=await import('nodemailer')
  const port=Number(env.ATLAS_SMTP_PORT||465)
  if (![465,587].includes(port)) throw routeError(503,'SMTP inválido.')
  const transport=nodemailer.createTransport({host:env.ATLAS_SMTP_HOST,port,secure:port===465,requireTLS:port===587,
    auth:{user:env.ATLAS_SMTP_USER,pass:env.ATLAS_SMTP_PASSWORD},
    connectionTimeout:10000,greetingTimeout:10000,socketTimeout:10000,tls:{minVersion:'TLSv1.2',rejectUnauthorized:true}})
  await transport.sendMail({from:env.ATLAS_EMAIL_FROM,to:email,subject:'Código de confirmação Atlas',text:'Seu código de confirmação é '+code+'. Expira em 10 minutos. Não compartilhe.'})
}
export async function sendRegistrationCode(db, email, secret, env=process.env, send=deliverCode,purpose='register') {
  if (!emailConfigured(env)) throw routeError(503, 'Cadastro por e-mail temporariamente indisponível. Use o Google.')
  if (!await authBudget(db, 'email-send:'+email, 3, 3600)) throw routeError(429, 'Aguarde antes de solicitar outro código.')
  const code = String(crypto.randomInt(0, 100000000)).padStart(8,'0')
  const digest = codeDigest(email,code,secret,purpose)
  await db.query(`INSERT INTO atlas_email_codes(email,digest,expires_at) VALUES($1,$2,NOW()+INTERVAL '10 minutes')
    ON CONFLICT(email) DO UPDATE SET digest=EXCLUDED.digest, expires_at=EXCLUDED.expires_at, attempts=0, created_at=NOW()`,[email,digest])
  try { await send(email,code,env) } catch { throw routeError(503,'Não foi possível enviar o código. Tente novamente.') }
}
// Call in the registration transaction. Invalid attempts are separately rate limited before BEGIN.
export async function consumeRegistrationCode(db,email,code,secret,purpose='register') {
  if (!/^\d{8}$/.test(code)) return false
  const result = await db.query(`DELETE FROM atlas_email_codes WHERE email=$1 AND digest=$2 AND expires_at>NOW() RETURNING email`,[email,codeDigest(email,code,secret,purpose)])
  return result.rowCount===1
}
