import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { takeErasureToast } from './erasureToast'

// On the centre's home after a deletion's sign-out: what was deleted and what became of the login (G-D2).
export const ErasureDoneToast = () => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  useEffect(() => {
    const message = takeErasureToast()
    if (message) enqueueSnackbar(t(message), { variant: 'success' })
  }, [enqueueSnackbar, t])
  return null
}
