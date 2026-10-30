import { useEffect, useRef, useState } from 'react'

import { motion } from 'src/app/motion'
import { mockupTokens } from 'src/app/tokens'

import { type FieldSaveError, type FieldSaveState, IDLE } from './fieldSave'

// The check stays drawn this long, then fades out and the slot is empty again.
const SAVED_FOR = motion.enter + mockupTokens.fieldSave.savedHold + motion.exit

type FieldAutosaveOptions<V> = {
  // The value as saved when the field appears; committing it again saves nothing.
  initial: V
  save: (value: V) => Promise<unknown>
  describe: (error: unknown) => FieldSaveError
  same?: (a: V, b: V) => boolean
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

// One field that saves on its own (screen-component-field-save). `commit` saves a value unless it is the one committed
// last; while a save runs, a newer value waits and replaces any value already waiting, so one save at a time runs per
// field and the last one wins. The loader shows only after the loader delay and then stays at least its minimum; the
// check clears itself. `retry` saves the last value again (the X of a failed save).
export const useFieldAutosave = <V>({ initial, save, describe, same = sameJson }: FieldAutosaveOptions<V>) => {
  const [status, setStatus] = useState<FieldSaveState>(IDLE)
  const options = useRef({ save, describe })
  options.current = { save, describe }
  const running = useRef(false)
  const waiting = useRef<{ value: V } | null>(null)
  const last = useRef<{ value: V }>({ value: initial })
  const committed = useRef<V>(initial)
  const timers = useRef<number[]>([])

  const later = (run: () => void, delay: number) => {
    timers.current.push(window.setTimeout(run, delay))
  }
  const clearTimers = () => {
    for (const timer of timers.current) window.clearTimeout(timer)
    timers.current = []
  }

  const start = (value: V) => {
    clearTimers()
    running.current = true
    last.current = { value }
    setStatus(IDLE)
    let shownAt: number | null = null
    later(() => {
      shownAt = Date.now()
      setStatus({ state: 'saving' })
    }, motion.loaderDelay)
    const settle = (next: FieldSaveState) => {
      clearTimers()
      const wait = shownAt === null ? 0 : Math.max(0, shownAt + motion.loaderMin - Date.now())
      later(() => {
        running.current = false
        const queued = waiting.current
        waiting.current = null
        if (queued) {
          start(queued.value)
          return
        }
        setStatus(next)
        if (next.state === 'saved') {
          later(() => {
            setStatus(IDLE)
          }, SAVED_FOR)
        }
      }, wait)
    }
    options.current.save(value).then(
      () => {
        settle({ state: 'saved' })
      },
      (error: unknown) => {
        settle({ state: 'error', error: options.current.describe(error) })
      },
    )
  }

  // Timers outlive a removed field otherwise; nothing else is synchronised here.
  useEffect(() => clearTimers, [])

  return {
    status,
    commit: (value: V) => {
      if (same(value, committed.current)) return
      committed.current = value
      if (running.current) waiting.current = { value }
      else start(value)
    },
    retry: () => {
      if (!running.current) start(last.current.value)
    },
  }
}
