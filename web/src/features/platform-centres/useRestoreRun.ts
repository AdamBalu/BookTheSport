import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { getRestoresGetQueryOptions, useRestoresCreate } from 'src/api/endpoints/platform/platform'

import type { CentreRestoreDto } from 'src/api/model'

export const RESTORE_POLL_MS = 1500

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

// Starts a restore and polls GET /platform/restores/:id until it is completed or failed. A second start while one
// runs is ignored here (the ref holds before any re-render), and the api refuses it with DATA_JOB_RUNNING anyway
// (Review Focus 3). Resolves null for an ignored start.
export const useRestoreRun = () => {
  const queryClient = useQueryClient()
  const create = useRestoresCreate()
  const inFlight = useRef(false)
  const [running, setRunning] = useState(false)

  const run = async (snapshotId: string) => {
    let job = await create.mutateAsync({ data: { snapshotId } })
    while (job.status === 'running') {
      await pause(RESTORE_POLL_MS)
      job = await queryClient.query(getRestoresGetQueryOptions(job.id, { query: { staleTime: 0 } }))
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
