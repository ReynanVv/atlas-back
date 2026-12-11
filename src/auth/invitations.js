export async function lockInvitation(client, tokenHash) {
  const { rows } = await client.query(
    'SELECT id, trainer_id, student_email, accepted_at, expires_at FROM atlas_invitations WHERE token_hash = $1 FOR UPDATE',
    [tokenHash]
  )
  return rows[0] || null
}

export function invitationError(invitation, userId = null, now = Date.now()) {
  if (!invitation) return { status: 404, error: 'Convite inválido.' }
  if (invitation.accepted_at) return { status: 409, error: 'Este convite já foi aceito.' }
  if (invitation.expires_at && new Date(invitation.expires_at).getTime() <= now) {
    return { status: 410, error: 'Este convite expirou. Solicite um novo link ao treinador.' }
  }
  if (userId && invitation.trainer_id === userId) return { status: 400, error: 'Você não pode aceitar o próprio convite.' }
  return null
}
