import { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Keycloak refuses a sign-in that overlaps another of the same account (measured on the dev realm: a second attempt
// within about 150 ms gets 401, then the quick-login lock), and test-* users are shared by every run on this machine.
// Within one worker the attempts are awaited one by one, which is safe; across processes each attempt takes a turn from
// a file per user, at least GAP_MS after another process's. Accounts a run made up never collide, so they skip this.

const DIR = join(tmpdir(), 'bts-keycloak-turns')
const GAP_MS = 2000
const STALE_LOCK_MS = 5000

type Slot = { at: number; pid: number }

const readSlot = (file: string): Slot => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Slot
  } catch {
    return { at: 0, pid: 0 }
  }
}

const takeLock = async (lock: string) => {
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'))
      return
    } catch {
      try {
        if (Date.now() - statSync(lock).mtimeMs > STALE_LOCK_MS) rmSync(lock, { force: true })
      } catch {
        // Released in between.
      }
      await new Promise((done) => setTimeout(done, 5))
    }
  }
}

export const keycloakTurn = async (user: string) => {
  if (!user.startsWith('test-')) return
  mkdirSync(DIR, { recursive: true })
  const file = join(DIR, `${user}.json`)
  const lock = `${file}.lock`
  await takeLock(lock)
  let at: number
  try {
    const last = readSlot(file)
    at = last.pid === process.pid ? Date.now() : Math.max(Date.now(), last.at + GAP_MS)
    writeFileSync(file, JSON.stringify({ at, pid: process.pid } satisfies Slot))
  } finally {
    rmSync(lock, { force: true })
  }
  const wait = at - Date.now()
  if (wait > 0) await new Promise((done) => setTimeout(done, wait))
}
