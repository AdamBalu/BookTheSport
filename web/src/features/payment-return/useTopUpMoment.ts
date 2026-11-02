import { useEffect, useState } from 'react'
import { useMediaQuery } from '@mui/material'

import { reducedMotionQuery } from 'src/app/motion'

import type { MyPaymentDto } from 'src/api/model'

const STORAGE_PREFIX = 'topUpMoment:'
const FRESH_MS = 15 * 60_000

// Storage that can't answer can't promise one play, so it reads as played: the finished state is still the whole result.
const played = (paymentId: string) => {
  try {
    return window.sessionStorage.getItem(STORAGE_PREFIX + paymentId) !== null
  } catch {
    return true
  }
}

const remember = (paymentId: string) => {
  try {
    window.sessionStorage.setItem(STORAGE_PREFIX + paymentId, '1')
  } catch {
    // Nothing to keep it in: `played` already reads as played where this fails.
  }
}

// Whether this view of a paid top-up is the moment the money came: once per payment, and not for an old payment's link
// opened in a new tab, whose balance has long moved on. Decided once on arrival; the write is the effect's external sync.
export const useTopUpMoment = ({ id, paidAt }: Pick<MyPaymentDto, 'id' | 'paidAt'>) => {
  const reduced = useMediaQuery(reducedMotionQuery, { noSsr: true })
  const [play] = useState(
    () => !reduced && paidAt !== null && Date.now() - Date.parse(paidAt) < FRESH_MS && !played(id),
  )
  useEffect(() => {
    remember(id)
  }, [id])
  return play
}
