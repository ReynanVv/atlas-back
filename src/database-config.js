// Keep Render private network connections compatible, verify public endpoints.
export function databaseConfig(connectionString, env = process.env) {
  const url = new URL(connectionString)
  const publicRender = url.hostname.endsWith('.render.com')
  const mode = env.DATABASE_SSL_MODE || (publicRender ? 'verify-full' : url.searchParams.get('sslmode') || 'disable')
  if (!['disable','require','verify-full'].includes(mode)) throw new Error('DATABASE_SSL_MODE inválido.')
  if (publicRender && mode !== 'verify-full') throw new Error('PostgreSQL externo do Render exige verificação TLS.')
  // pg's connection-string SSL options override its explicit ssl object. Remove
  // those options so the security mode cannot be silently downgraded.
  for (const key of ['ssl','sslmode','sslcert','sslkey','sslrootcert','uselibpqcompat']) url.searchParams.delete(key)
  const ssl = mode === 'disable' ? false : {
    rejectUnauthorized: mode === 'verify-full',
    ...(env.DATABASE_SSL_CA && mode === 'verify-full' ? { ca: env.DATABASE_SSL_CA } : {}),
  }
  return { connectionString: url.toString(), ssl, connectionTimeoutMillis: 5000, statement_timeout: 15000, lock_timeout: 5000, idle_in_transaction_session_timeout: 20000 }
}
