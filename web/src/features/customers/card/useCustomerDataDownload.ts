import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import { getAuditLogGetAllQueryKey } from 'src/api/endpoints/audit-log/audit-log'
import { useCentre } from 'src/centre/useCentre'
import { downloadPostedFile } from 'src/utils/downloadFile'

// "Stáhnout údaje zákazníka": the customer's copy of their data (§2.5), under the api's own file name.
export const useCustomerDataDownload = (customerId: string) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const { slug } = useCentre()
  return async () => {
    try {
      await downloadPostedFile(`/customers/${customerId}/data-export`, undefined, `bookthesport-data-${slug}.json`)
      enqueueSnackbar(t('customers.export.customerDone'), { variant: 'success' })
      void queryClient.invalidateQueries({ queryKey: getAuditLogGetAllQueryKey() })
    } catch {
      enqueueSnackbar(t('customers.export.failed'), { variant: 'error' })
    }
  }
}
