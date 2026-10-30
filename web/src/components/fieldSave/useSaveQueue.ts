import { useRef } from 'react'

// Saves of one screen in the order they were committed: each starts when the one before it has settled, so writes that
// each send the whole saved state plus one change never overwrite each other.
export const useSaveQueue = () => {
  const tail = useRef<Promise<unknown>>(Promise.resolve())
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.current.then(task, task)
    tail.current = run.catch(() => undefined)
    return run
  }
}
