import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { downloadPostedFile } from 'src/utils/downloadFile'

const EXPORT_PATH = '/reception/payments/daily/export'

const noop = () => undefined

// "Export CSV": the day as the filter shows it; the api leaves customer names out of the file.
export const useDailyExport = (date: string, staffMemberId: string | null) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const beat = useConfirmBeat()
  const [exporting, setExporting] = useState(false)
  const run = async () => {
    setExporting(true)
    try {
      await downloadPostedFile(
        EXPORT_PATH,
        { date, ...(staffMemberId !== null && { staffMemberId }) },
        `platby-${date}.csv`,
      )
      beat.play(noop)
    } catch {
      enqueueSnackbar(t('dailyPayments.export.failed'), { variant: 'error' })
    } finally {
      setExporting(false)
    }
  }
  return { run, exporting, done: beat.done }
}
