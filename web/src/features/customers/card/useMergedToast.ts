import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { useSnackbar } from 'notistack'

import type { CustomerCardDto } from 'src/api/model'

export type MergedState = { merged: true }

const isMerged = (state: unknown): state is MergedState =>
  typeof state === 'object' && state !== null && 'merged' in state

// G-C1: a merged profile's card opens its survivor (router state, never the URL); once the survivor's card is in,
// the info toast names it and the state is dropped, so a reload or Back does not repeat it.
export const useMergedToast = (card: CustomerCardDto | undefined) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const location = useLocation()
  const navigate = useNavigate()
  const merged = isMerged(location.state)
  const name = card ? `${card.firstName} ${card.lastName}` : null
  useEffect(() => {
    if (!merged || name === null) return
    enqueueSnackbar(t('customerCard.merged', { name }), { variant: 'info', preventDuplicate: true })
    void navigate(location.pathname, { replace: true, state: null })
  }, [merged, name, enqueueSnackbar, t, navigate, location.pathname])
}
