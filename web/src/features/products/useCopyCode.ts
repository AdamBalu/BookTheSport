import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

export const useCopyCode = () => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const [copied, setCopied] = useState(false)
  return {
    copied,
    copy: (code: string) => {
      navigator.clipboard.writeText(code).then(
        () => {
          setCopied(true)
        },
        () => {
          enqueueSnackbar(t('products.codes.copyFailed'), { variant: 'error' })
        },
      )
    },
  }
}
