import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import { getAuditLogGetAllQueryKey } from 'src/api/endpoints/audit-log/audit-log'
import { useCentre } from 'src/centre/useCentre'
import { csvRowCount } from 'src/utils/csvRowCount'
import { downloadPostedFile } from 'src/utils/downloadFile'

const EXPORT_PATH = '/customers/export'

// "Exportovat": the file of the chosen group (or everyone) under the api's own file name; its one entry joins the audit
// log. The toast counts the file's rows, since the route answers only the file.
export const useCustomerExport = (groupId: string | null) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const { slug } = useCentre()
  const [exporting, setExporting] = useState(false)

  const run = async () => {
    setExporting(true)
    try {
      const body = groupId === null ? {} : { groupId }
      const file = await downloadPostedFile(EXPORT_PATH, body, `bookthesport-customers-${slug}.csv`)
      enqueueSnackbar(t('customers.export.done', { count: csvRowCount(await file.text()) }), { variant: 'success' })
      void queryClient.invalidateQueries({ queryKey: getAuditLogGetAllQueryKey() })
    } catch {
      enqueueSnackbar(t('customers.export.failed'), { variant: 'error' })
    } finally {
      setExporting(false)
    }
  }

  return { run, exporting }
}
