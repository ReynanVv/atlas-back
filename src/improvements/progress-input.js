export const MEASURES=['weight','waist','hips','chest','arm','thigh']
const invalid=message=>Object.assign(new Error(message),{statusCode:400})
export function optionalDate(value){
  if(value==null||value==='')return null
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw invalid('Informe uma data válida.')
  const date=new Date(value+'T12:00:00Z')
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==value)throw invalid('Informe uma data válida.')
  return value
}
export function shortText(value,max,required=false){
  if(value!=null&&typeof value!=='string')throw invalid('Informe um texto válido.')
  const text=String(value??'').trim()
  if((required&&!text)||text.length>max)throw invalid('Texto obrigatório ou muito longo.')
  return text
}
export function optionalUuid(value){
  if(value==null||value==='')return null
  if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))throw invalid('Identificador inválido.')
  return value
}
export function normalizeAssessment(body={}){
  const data={}
  for(const key of MEASURES){
    const raw=body[key]
    if(raw==null||raw===''){data[key]=null;continue}
    if(!['string','number'].includes(typeof raw))throw invalid('Medida inválida.')
    const n=Number(raw)
    if(!Number.isFinite(n)||n<=0||n>500)throw invalid('Informe medidas maiores que zero e menores ou iguais a 500.')
    data[key]=Math.round(n*100)/100
  }
  return {...data,measuredOn:optionalDate(body.measuredOn)||new Date().toISOString().slice(0,10),notes:shortText(body.notes,500),trainerId:optionalUuid(body.trainerId)}
}
export function normalizeMedia(value,kind){
  if(value==null||value==='')return null
  const max=kind==='photo'?2*1024*1024:5*1024*1024
  if(typeof value!=='string'||value.length>Math.ceil(max*4/3)+128)throw invalid('Arquivo excede o tamanho permitido.')
  const match=/^data:(image\/(?:jpeg|png|webp)|video\/mp4);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)
  if(!match)throw invalid('Formato não suportado. Use JPEG, PNG, WebP ou vídeo MP4.')
  const mime=match[1],buffer=Buffer.from(match[2],'base64')
  if(!buffer.length||buffer.length>max)throw invalid('Arquivo excede o tamanho permitido.')
  const valid=mime==='image/jpeg'?buffer.length>3&&buffer[0]===255&&buffer[1]===216&&buffer[2]===255
    :mime==='image/png'?buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    :mime==='image/webp'?buffer.toString('ascii',0,4)==='RIFF'&&buffer.toString('ascii',8,12)==='WEBP'
    :buffer.length>=12&&buffer.toString('ascii',4,8)==='ftyp'
  if(!valid||(kind==='photo'&&!mime.startsWith('image/'))||(kind==='video'&&mime!=='video/mp4'))throw invalid('Arquivo inválido ou incompatível.')
  return {kind,mime,buffer}
}
export function normalizeGoal(body={}){
  return {title:shortText(body.title,120,true),target:shortText(body.target,240,true),dueOn:optionalDate(body.dueOn),trainerId:optionalUuid(body.trainerId)}
}
