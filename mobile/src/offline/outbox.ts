import { createMMKV } from 'react-native-mmkv'
import { isAxiosError } from 'axios'
import { randomUUID } from 'expo-crypto'
import { create } from 'zustand'

import { showSnackbar } from 'src/common/snackbar.store'
import { i18n } from 'src/i18n/i18n'

import type { QueryClient, QueryKey } from '@tanstack/react-query'

export type OutboxEntry = {
  id: string // uuid, generated at enqueue
  kind: string // registered handler key, e.g. 'booking.create'
  payload: unknown // zod-validated by the handler on replay
  createdAt: string // ISO — device time, sent as clientCreatedAt for server-side ordering
  attempts: number
}

type OutboxHandler = {
  /** Validates the payload and performs the request. */
  run: (payload: unknown, entry: OutboxEntry) => Promise<unknown>
  /** Query keys invalidated after a successful replay. */
  invalidates: QueryKey[]
}

const MAX_ATTEMPTS = 5
const BASE_BACKOFF_MS = 2_000
const ENTRIES_KEY = 'entries'
const DEAD_LETTER_KEY = 'dead-letter'

const storage = createMMKV({ id: 'outbox' })
const handlers = new Map<string, OutboxHandler>()

const read = (key: string): OutboxEntry[] => {
  const raw = storage.getString(key)
  return raw === undefined ? [] : (JSON.parse(raw) as OutboxEntry[])
}

// Drives the pending-sync indicator; mirrors the persisted entries.
export const useOutboxStore = create<{ size: number }>()(() => ({ size: read(ENTRIES_KEY).length }))

const writeEntries = (entries: OutboxEntry[]) => {
  storage.set(ENTRIES_KEY, JSON.stringify(entries))
  useOutboxStore.setState({ size: entries.length })
}

const deadLetter = (entry: OutboxEntry) => {
  storage.set(DEAD_LETTER_KEY, JSON.stringify([...read(DEAD_LETTER_KEY), entry]))
}

export const registerOutboxHandler = (kind: string, handler: OutboxHandler) => {
  handlers.set(kind, handler)
}

export const getOutboxEntries = () => read(ENTRIES_KEY)

export const enqueue = (kind: string, payload: unknown): OutboxEntry => {
  const entry: OutboxEntry = { id: randomUUID(), kind, payload, createdAt: new Date().toISOString(), attempts: 0 }
  writeEntries([...read(ENTRIES_KEY), entry])
  return entry
}

const isBusinessRejection = (error: unknown) => {
  const status = isAxiosError(error) ? error.response?.status : undefined
  return status !== undefined && status >= 400 && status < 500
}

let replaying = false
let retryTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Replays FIFO. Success → drop + invalidate. Business rejection (4xx) → dead-letter + notify (the server is the source
 * of truth, no client-side merge). Transient failure (network/5xx) → keep, stop (order is preserved), retry with
 * backoff; after MAX_ATTEMPTS → dead-letter + notify.
 */
export const replayOutbox = async (queryClient: QueryClient): Promise<void> => {
  if (replaying) return
  replaying = true
  clearTimeout(retryTimer)
  try {
    for (const entry of read(ENTRIES_KEY)) {
      const handler = handlers.get(entry.kind)
      if (handler === undefined) break // registered by its feature on import; keep until it is
      const rest = read(ENTRIES_KEY).filter((e) => e.id !== entry.id)
      try {
        await handler.run(entry.payload, entry)
        writeEntries(rest)
        await Promise.all(handler.invalidates.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
      } catch (error) {
        const failed = { ...entry, attempts: entry.attempts + 1 }
        if (isBusinessRejection(error) || failed.attempts >= MAX_ATTEMPTS) {
          deadLetter(failed)
          writeEntries(rest)
          showSnackbar(i18n.t(isBusinessRejection(error) ? 'offline.rejected' : 'offline.gaveUp'), 'error')
          continue
        }
        writeEntries([failed, ...rest])
        retryTimer = setTimeout(() => void replayOutbox(queryClient), BASE_BACKOFF_MS * 2 ** failed.attempts)
        break
      }
    }
  } finally {
    replaying = false
  }
}
