import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import { getAddOnsGetAllQueryKey, useAddOnsUpdate } from 'src/api/endpoints/catalogue/catalogue'
import { useImmediateSetting } from 'src/common/useImmediateSetting'
import { errorMessageKey } from 'src/utils/apiError'

import { ADD_ON_LIST } from './catalogue.format'
import { useCatalogueRefresh } from './useCatalogueRefresh'

import type { AddOnDto, AddOnPage } from 'src/api/model'

// The add-on row's "online" toggle applies on the tap (the settings-on-tap pattern): the row follows at once, the
// saves of one add-on queue in its own scope, and the answer replaces the add-on in the cached list. A refused
// last tap re-reads the catalogue (the add-on or its sport may have changed meanwhile).
export const useAddOnOnline = (addOn: AddOnDto) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const refresh = useCatalogueRefresh()
  const update = useAddOnsUpdate({
    mutation: {
      scope: { id: `add-on-online-${addOn.id}` },
      onSuccess: (saved) => {
        queryClient.setQueryData<AddOnPage>(
          getAddOnsGetAllQueryKey(addOn.activityId, ADD_ON_LIST),
          (page) => page && { ...page, data: page.data.map((item) => (item.id === saved.id ? saved : item)) },
        )
      },
    },
  })
  return useImmediateSetting({
    saved: addOn.onlineEnabled,
    save: (onlineEnabled: boolean) => update.mutateAsync({ addOnId: addOn.id, data: { onlineEnabled } }),
    readKey: getAddOnsGetAllQueryKey(addOn.activityId),
    onError: (error) => {
      enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
      refresh({ activityIds: [addOn.activityId] })
    },
  })
}
