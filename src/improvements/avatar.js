import { routeError } from './access.js'
const LIMIT=1024*1024
export function validateAvatar(value) {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || value.length > Math.ceil(LIMIT*4/3)+32) throw routeError(400,'Foto inválida ou acima de 1 MB.')
  const match=value.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/)
  if (!match) throw routeError(400,'Use uma imagem JPEG, PNG ou WebP.')
  const [,format,encoded]=match
  const bytes=Buffer.from(encoded,'base64')
  if(bytes.length>LIMIT || bytes.length<12 || bytes.toString('base64')!==encoded) throw routeError(400,'Foto inválida ou acima de 1 MB.')
  const valid=format==='jpeg' ? bytes[0]===255&&bytes[1]===216&&bytes[2]===255 : format==='png' ? bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) : bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'
  if(!valid) throw routeError(400,'Formato da foto inválido.')
  return value
}
