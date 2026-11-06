import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useCentre } from 'src/centre/useCentre'
import { downloadPostedFile } from 'src/utils/downloadFile'

const EXPORT_PATH = '/me/data-export'

// "Stáhnout moje data": the copy of what this centre holds, as a direct download; nothing is stored or mailed (§2.5).
export const useMyDataDownload = () => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { slug } = useCentre()
  const [downloading, setDownloading] = useState(false)

  const download = async () => {
    if (downloading) return
    setDownloading(true)
    try {
      await downloadPostedFile(EXPORT_PATH, undefined, `book-a-sport-data-${slug}.json`)
    } catch {
      enqueueSnackbar(t('account.data.downloadFailed'), { variant: 'error' })
    } finally {
      setDownloading(false)
    }
  }

  return { download, downloading }
}
