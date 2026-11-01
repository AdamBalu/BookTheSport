import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'

import { getWalletGetWalletQueryKey } from 'src/api/endpoints/credit/credit'
import { getCreditSettingsGetQueryKey, useCreditSettingsPatch } from 'src/api/endpoints/credit-settings/credit-settings'
import { describeSaveError } from 'src/components/fieldSave/describeSaveError'

import type { PatchCreditSettingsDto } from 'src/api/model'

const CUSTOMER_CREDIT = /\/customers\/[^/]+\/credit$/u

// One field's PATCH. The answer is the settings; the wallet and every customer's top-up options read them too.
export const useCreditSettingsSave = () => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const patch = useCreditSettingsPatch()
  return {
    save: async (data: PatchCreditSettingsDto) => {
      const settings = await patch.mutateAsync({ data })
      queryClient.setQueryData(getCreditSettingsGetQueryKey(), settings)
      void queryClient.invalidateQueries({ queryKey: getWalletGetWalletQueryKey() })
      void queryClient.invalidateQueries({
        predicate: ({ queryKey: [path] }) => typeof path === 'string' && CUSTOMER_CREDIT.test(path),
      })
      return settings
    },
    describe: (error: unknown) => describeSaveError(t, error),
  }
}
