import { useEffect, useState } from 'react'
import { useMediaQuery } from '@mui/material'

import { reducedMotionQuery } from 'src/app/motion'

const STORAGE_PREFIX = 'successMoment:'
const FRESH_MS = 15 * 60_000

// Storage that can't answer can't promise one play, so it reads as played: the finished state is still the whole result.
const played = (id: string) => {
  try {
    return window.sessionStorage.getItem(STORAGE_PREFIX + id) !== null
  } catch {
    return true
  }
}

const remember = (id: string) => {
  try {
    window.sessionStorage.setItem(STORAGE_PREFIX + id, '1')
  } catch {
    // Nothing to keep it in: `played` already reads as played where this fails.
  }
}

// Whether this view is the moment the thing happened at `at` (null: no such moment known): once per `id` (a payment, an
// order), and not for an old link opened in a new tab. Decided once on arrival; the write is the effect's external sync.
export const useSuccessMoment = (id: string, at: string | null) => {
  const reduced = useMediaQuery(reducedMotionQuery, { noSsr: true })
  const [play] = useState(() => !reduced && at !== null && Date.now() - Date.parse(at) < FRESH_MS && !played(id))
  useEffect(() => {
    remember(id)
  }, [id])
  return play
}
