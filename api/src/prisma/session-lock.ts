import { Client, ClientConfig } from 'pg'

export const SESSION_LOCK = Symbol('SESSION_LOCK')

/**
 * A named, cluster-wide mutex for work that must not hold a transaction: a session-level Postgres advisory lock on a
 * connection of its own, taken and released outside any transaction (ADR-0021 draft: no transaction during an external
 * call). Serialises the same work across replicas, e.g. a read-merge-write of a Keycloak client.
 */
export interface SessionLock {
  run<T>(name: string, fn: () => Promise<T>): Promise<T>
}

/** The parts of a `pg` client the lock uses (a spec passes a fake). */
export type SessionLockClient = Pick<Client, 'connect' | 'query' | 'end' | 'on'>

interface PgSessionLockOptions {
  connectionString: string | undefined
  /** Bounds the connect, like every other outbound call (`HTTP_TIMEOUT`). */
  connectTimeoutMs: number
  warn: (record: { message: string; code: string; reason: string }) => void
  createClient?: (config: ClientConfig) => SessionLockClient
}

/** Waiting longer than this for the lock fails the call: a stuck holder must not pile up requests behind it. */
const LOCK_TIMEOUT = '30s'

/** One short-lived connection per call: the lock is rare (centre create, invitations, a nightly task). */
export class PgSessionLock implements SessionLock {
  constructor(private readonly options: PgSessionLockOptions) {}

  async run<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const { connectionString, connectTimeoutMs, warn, createClient = (config) => new Client(config) } = this.options
    const client = createClient({ connectionString, connectionTimeoutMillis: connectTimeoutMs })
    // Without a listener an error on the idle connection would crash the process. The lock dies with the session.
    client.on('error', (err: Error) => {
      warn({ message: 'Session lock connection failed', code: 'SESSION_LOCK_CONNECTION_FAILED', reason: err.message })
    })
    try {
      await client.connect()
      await client.query(`SET lock_timeout = '${LOCK_TIMEOUT}'`)
      await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [name])
      try {
        return await fn()
      } finally {
        await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [name])
      }
    } finally {
      await client.end()
    }
  }
}
