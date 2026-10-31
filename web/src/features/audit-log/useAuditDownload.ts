import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import { getAuditLogGetAllQueryKey } from 'src/api/endpoints/audit-log/audit-log'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { csvRowCount } from 'src/utils/csvRowCount'
import { downloadPostedFile } from 'src/utils/downloadFile'

import type { AuditLogFilterDto } from 'src/api/model'

const EXPORT_PATH = '/audit-log/export'
// The api stops the file here (design §2.2) and says nothing about it: a file this long may have been cut.
const EXPORT_CAP = 50_000

const noop = () => undefined

// "Stáhnout": the file of what the filters show, under the api's own file name. Its one audit entry joins the list.
export const useAuditDownload = (filter: AuditLogFilterDto & { from: string; to: string }) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const beat = useConfirmBeat()
  const [downloading, setDownloading] = useState(false)

  const download = async () => {
    setDownloading(true)
    try {
      const file = await downloadPostedFile(EXPORT_PATH, filter, `audit-log-${filter.from}-${filter.to}.csv`)
      beat.play(noop)
      void queryClient.invalidateQueries({ queryKey: getAuditLogGetAllQueryKey() })
      if (csvRowCount(await file.text()) >= EXPORT_CAP)
        enqueueSnackbar(t('auditLog.download.capped'), { variant: 'warning', persist: true })
    } catch {
      enqueueSnackbar(t('auditLog.download.failed'), { variant: 'error' })
    } finally {
      setDownloading(false)
    }
  }

  return { download, downloading, done: beat.done }
}
