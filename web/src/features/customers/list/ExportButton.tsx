import { useTranslation } from 'react-i18next'

import { DownloadIcon } from 'src/components/icons/icons'

import { ExportAction } from './CustomersListView.styles'
import { useCustomerExport } from './useCustomerExport'

// G-D4: the page's second action, its loader in place of the icon while the file is built.
export const ExportButton = ({ groupId }: { groupId: string | null }) => {
  const { t } = useTranslation()
  const { run, exporting } = useCustomerExport(groupId)
  return (
    <ExportAction
      size="small"
      startIcon={<DownloadIcon />}
      loading={exporting}
      loadingPosition="start"
      aria-busy={exporting}
      onClick={() => void run()}
    >
      {t('customers.export.action')}
    </ExportAction>
  )
}
