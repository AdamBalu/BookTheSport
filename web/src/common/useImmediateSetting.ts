import { useRef, useState } from 'react'
import { type QueryKey, useQueryClient } from '@tanstack/react-query'

type ImmediateSetting<T> = {
  saved: T
  save: (value: T) => Promise<unknown>
  show?: (value: T) => void
  readKey: QueryKey
  onError: (error: unknown) => void
}

// A setting that follows every tap at once and saves in the background. The saves queue in one mutation scope, so
// the last tap is the last write; only a failure of the last one returns the setting to the value the api last
// accepted. A read of `readKey` already on its way would carry the old value, so it is cancelled.
export const useImmediateSetting = <T>({ saved, save, show, readKey, onError }: ImmediateSetting<T>) => {
  const queryClient = useQueryClient()
  const [chosen, setChosen] = useState<{ value: T } | null>(null)
  const inFlight = useRef(0)
  const latest = useRef(0)
  const accepted = useRef(saved)

  const change = (value: T) => {
    if (inFlight.current === 0) accepted.current = saved
    inFlight.current += 1
    latest.current += 1
    const tap = latest.current
    setChosen({ value })
    show?.(value)
    void queryClient.cancelQueries({ queryKey: readKey })
    void save(value)
      .then(
        () => {
          accepted.current = value
        },
        (error: unknown) => {
          if (tap !== latest.current) return
          show?.(accepted.current)
          onError(error)
        },
      )
      .finally(() => {
        inFlight.current -= 1
        if (inFlight.current === 0) setChosen(null)
      })
  }

  return { value: chosen ? chosen.value : saved, change }
}
