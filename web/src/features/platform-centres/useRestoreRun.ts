import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { getRestoresGetQueryOptions, useRestoresCreate } from 'src/api/endpoints/platform/platform'
import { isTransientError } from 'src/utils/apiError'

import type { CentreRestoreDto } from 'src/api/model'

export const RESTORE_POLL_MS = 1500
// After a failed poll the next one waits one interval longer, up to four intervals; ten failures in a row end the run.
const MAX_BACKOFF_STEPS = 4
const MAX_POLL_FAILURES = 10

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

// Starts a restore and polls GET /platform/restores/:id until it is completed or failed. A second start while one
// runs is ignored here (the ref holds before any re-render), and the api refuses it with DATA_JOB_RUNNING anyway
// (Review Focus 3). A network error or 5xx on a poll is retried with a backoff, since the job runs on regardless;
// a 4xx or a refused start ends the run. Resolves null for an ignored start or once the dialog unmounted.
export const useRestoreRun = () => {
  const queryClient = useQueryClient()
  const create = useRestoresCreate()
  const inFlight = useRef(false)
  const mounted = useRef(false)
  const [running, setRunning] = useState(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const poll = (id: string) =>
    queryClient.query(getRestoresGetQueryOptions(id, { query: { staleTime: 0, retry: false } }))

  const run = async (snapshotId: string): Promise<CentreRestoreDto | null> => {
    let job = await create.mutateAsync({ data: { snapshotId } })
    let failures = 0
    while (job.status === 'running') {
      await pause(RESTORE_POLL_MS * (1 + Math.min(failures, MAX_BACKOFF_STEPS - 1)))
      if (!mounted.current) return null
      try {
        job = await poll(job.id)
        failures = 0
      } catch (error) {
        failures += 1
        if (!isTransientError(error) || failures >= MAX_POLL_FAILURES) throw error
      }
    }
    return job
  }

  const restore = async (snapshotId: string): Promise<CentreRestoreDto | null> => {
    if (inFlight.current) return null
    inFlight.current = true
    setRunning(true)
    try {
      return await run(snapshotId)
    } finally {
      inFlight.current = false
      setRunning(false)
    }
  }

  return { restore, running }
}
