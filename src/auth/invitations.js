import { routeError } from '../improvements/access.js'

export async function lockInvitationByToken(db, tokenHash) {
  const { rows } = await db.query(
    'SELECT id, trainer_id, student_email, accepted_at, expires_at FROM atlas_invitations WHERE token_hash = $1 FOR UPDATE',
    [tokenHash]
  )
  const invitation = rows[0]
  if (!invitation) throw routeError(404, 'Convite inválido.')
  validateInvitation(invitation)
  return invitation
}
export function validateInvitation(invitation) {
  if (invitation.accepted_at) throw routeError(409, 'Este convite já foi aceito.')
  if (invitation.expires_at && new Date(invitation.expires_at) <= new Date()) {
    throw routeError(410, 'Este convite expirou. Solicite um novo link ao treinador.')
  }
}
export async function consumeInvitation(db, invitationId, email) {
  const result = await db.query(
    `UPDATE atlas_invitations SET accepted_at = NOW(), student_email = $2
     WHERE id = $1 AND accepted_at IS NULL AND (expires_at IS NULL OR expires_at > NOW()) RETURNING id`,
    [invitationId, email]
  )
  if (!result.rowCount) throw routeError(409, 'Convite já utilizado ou expirado.')
}
