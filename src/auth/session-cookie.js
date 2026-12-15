export const sessionCookieName='__Host-atlas_session'
export const cookieSessionMarker='cookie-session'
export const cookieMode=(env=process.env)=>env.ATLAS_COOKIE_AUTH==='true'
const options={httpOnly:true,secure:true,sameSite:'strict',path:'/'}
export function issueSession(res,token,env=process.env){
  if(!cookieMode(env))return token
  res.cookie(sessionCookieName,token,{...options,maxAge:12*60*60*1000})
  return cookieSessionMarker
}
export function clearSessionCookie(res,env=process.env){
  if(cookieMode(env))res.clearCookie(sessionCookieName,options)
}
export function readSessionToken(req,env=process.env){
  if(cookieMode(env)){
    const token=req.cookies?.[sessionCookieName]
    return typeof token==='string'&&/^[a-f0-9]{64}$/i.test(token)?token:''
  }
  const header=String(req.headers.authorization||'')
  return header.startsWith('Bearer ')?header.slice(7).trim():''
}
export function permittedCookieRequest(req,origins,env=process.env){
  if(!cookieMode(env)||['GET','HEAD','OPTIONS'].includes(req.method))return true
  return typeof req.headers.origin==='string'&&origins.has(req.headers.origin)
}
