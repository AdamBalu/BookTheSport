import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { type SnackbarKey, useSnackbar } from 'notistack'

import { CloseIcon } from 'src/components/icons/icons'

import { ToastCloseButton } from './ThemedToast.styles'
import { closeOnEscape } from './toastEscape'

export const ToastClose = ({ id }: { id: SnackbarKey }) => {
  const { t } = useTranslation()
  const { closeSnackbar } = useSnackbar()
  const close = useCallback(() => {
    closeSnackbar(id)
  }, [closeSnackbar, id])
  const listen = useCallback((button: HTMLButtonElement | null) => (button ? closeOnEscape(close) : undefined), [close])
  return (
    <ToastCloseButton ref={listen} aria-label={t('common.action.close')} onClick={close}>
      <CloseIcon />
    </ToastCloseButton>
  )
}
