import { ClientConfig } from 'pg'

import { PgSessionLock, SessionLockClient } from '../../src/prisma/session-lock'

/** A `pg` client that records what the lock does with it; `failOn` makes one query (or the connect) reject. */
function fakeClient(failOn?: string) {
  const calls: string[] = []
  const listeners = new Map<string, (err: Error) => void>()
  const step = (name: string) => {
    calls.push(name)
    return name === failOn ? Promise.reject(new Error(`${name} failed`)) : Promise.resolve()
  }
  const client = {
    connect: () => step('connect'),
    query: (sql: string) => step(sql.split('(')[0] ?? sql),
    end: () => step('end'),
    on: (event: string, listener: (err: Error) => void) => {
      listeners.set(event, listener)
      return client
    },
  }
  return { client: client as unknown as SessionLockClient, calls, listeners }
}

describe('PgSessionLock (T6 review)', () => {
  const warnings: string[] = []
  const configs: ClientConfig[] = []
  const lockWith = (fake: ReturnType<typeof fakeClient>) =>
    new PgSessionLock({
      connectionString: 'postgresql://unused',
      connectTimeoutMs: 1_234,
      warn: (record) => warnings.push(`${record.code}: ${record.reason}`),
      createClient: (config) => {
        configs.push(config)
        return fake.client
      },
    })

  beforeEach(() => {
    warnings.length = 0
    configs.length = 0
  })

  it('locks, runs, unlocks and ends, with a bounded connect', async () => {
    const fake = fakeClient()
    await expect(lockWith(fake).run('name', () => Promise.resolve('done'))).resolves.toBe('done')
    expect(fake.calls).toEqual([
      'connect',
      "SET lock_timeout = '30s'",
      'SELECT pg_advisory_lock',
      'SELECT pg_advisory_unlock',
      'end',
    ])
    expect(configs).toEqual([{ connectionString: 'postgresql://unused', connectionTimeoutMillis: 1_234 }])
  })

  it('unlocks and ends even when the work throws', async () => {
    const fake = fakeClient()
    await expect(lockWith(fake).run('name', () => Promise.reject(new Error('work failed')))).rejects.toThrow(
      'work failed',
    )
    expect(fake.calls.slice(-2)).toEqual(['SELECT pg_advisory_unlock', 'end'])
  })

  it('ends the client when the connect fails, and never runs the work', async () => {
    const fake = fakeClient('connect')
    let ran = false
    await expect(
      lockWith(fake).run('name', () => {
        ran = true
        return Promise.resolve()
      }),
    ).rejects.toThrow('connect failed')
    expect(ran).toBe(false)
    expect(fake.calls).toEqual(['connect', 'end'])
  })

  it('listens for connection errors, so an idle-connection error is logged instead of crashing the process', async () => {
    const fake = fakeClient()
    await lockWith(fake).run('name', () => Promise.resolve())
    fake.listeners.get('error')?.(new Error('terminating connection'))
    expect(warnings).toEqual(['SESSION_LOCK_CONNECTION_FAILED: terminating connection'])
  })
})
