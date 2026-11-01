import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'

import { getReceptionHoldingsGetShopQueryKey } from 'src/api/endpoints/holdings/holdings'
import { getMyProductOrdersGetShopQueryKey } from 'src/api/endpoints/payments/payments'
import {
  getProductsGetAllQueryKey,
  useProductsReplaceItems,
  useProductsUpdate,
} from 'src/api/endpoints/products/products'
import { describeSaveError } from 'src/components/fieldSave/describeSaveError'

import type { ProductItemInputDto, UpdateProductDto } from 'src/api/model'

// Any product write re-reads the admin's lists and what the shop and the desk offer.
export const useProductsRefresh = () => {
  const queryClient = useQueryClient()
  return () => {
    const keys = [
      [getProductsGetAllQueryKey()[0]],
      getMyProductOrdersGetShopQueryKey(),
      getReceptionHoldingsGetShopQueryKey(),
    ]
    for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey })
  }
}

export type ProductWrites = ReturnType<typeof useProductWrites>

// One field at a time saves on its own: the X says why the api refused, and the lists follow either way.
export const useProductWrites = () => {
  const { t } = useTranslation()
  const refresh = useProductsRefresh()
  const update = useProductsUpdate()
  const replace = useProductsReplaceItems()
  return {
    describe: (error: unknown) => describeSaveError(t, error),
    patch: (productId: string, data: UpdateProductDto) => update.mutateAsync({ productId, data }).finally(refresh),
    replaceItems: (productId: string, items: ProductItemInputDto[]) =>
      replace.mutateAsync({ productId, data: { items } }).finally(refresh),
  }
}
