import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { errorMessageKey } from 'src/utils/apiError'
import { downloadFile } from 'src/utils/downloadFile'

// "Přidat do kalendáře": the `.ics` of a booking or of an order, with what the button shows while it waits.
export const useCalendarDownload = (path: string, file: string) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const [downloading, setDownloading] = useState(false)
  const addToCalendar = async () => {
    setDownloading(true)
    try {
      await downloadFile(path, file)
    } catch (error) {
      enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
    } finally {
      setDownloading(false)
    }
  }
  return { downloading, addToCalendar }
}
