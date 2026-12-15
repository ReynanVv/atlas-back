import { routeError, inTransaction } from './access.js'

const MAX_VIDEO = 8 * 1024 * 1024
export const MAX_TRAINER_VIDEO_BYTES = 100 * 1024 * 1024

export function normalizeExerciseVideo(value, mime, filename) {
  if (value == null || value === '') return { data: null, mime: null, filename: null }
  const invalid = () => routeError(400, 'Vídeo inválido. Use MP4, MOV, WebM ou Ogg de até 8 MB.')
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_VIDEO * 4 / 3) + 128) throw invalid()
  if (!['video/mp4','video/quicktime','video/webm','video/ogg'].includes(mime)) throw invalid()
  const prefix = 'data:' + mime + ';base64,'
  const payload = value.startsWith(prefix) ? value.slice(prefix.length) : value
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(payload) || payload.length % 4 === 1) throw invalid()
  const data = Buffer.from(payload, 'base64')
  if (data.length < 12 || data.length > MAX_VIDEO) throw invalid()
  if (!isAllowedVideo(data, mime)) throw invalid()
  return { data, mime, filename: String(filename || 'video').slice(0,180) }
}

export function isAllowedVideo(data, mime) {
  if (!Buffer.isBuffer(data) || data.length < 12 || data.length > MAX_VIDEO) return false
  if (mime === 'video/mp4' || mime === 'video/quicktime') return data.toString('ascii',4,8)==='ftyp'
  if (mime === 'video/webm') return data.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]))
  if (mime === 'video/ogg') return data.toString('ascii',0,4)==='OggS'
  return false
}

// Serialize quota decisions across requests for the same trainer.
export async function withExerciseVideoQuota(pool, trainerId, data, insert) {
  if (!data) return insert(pool)
  return inTransaction(pool, async client => {
    await client.query('SELECT id FROM atlas_users WHERE id = $1 FOR UPDATE', [trainerId])
    const { rows } = await client.query(
      'SELECT COALESCE(SUM(octet_length(video_data)),0)::float8 AS bytes FROM atlas_exercises WHERE owner_id = $1',
      [trainerId]
    )
    if (Number(rows[0].bytes) + data.length > MAX_TRAINER_VIDEO_BYTES) {
      throw routeError(400, 'Limite de 100 MB de vídeos atingido. Exclua vídeos antigos para liberar espaço.')
    }
    return insert(client)
  })
}
