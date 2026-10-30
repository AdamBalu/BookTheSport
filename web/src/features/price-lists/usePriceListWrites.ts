import { useQueryClient } from '@tanstack/react-query'

import {
  getPriceListsGetAllQueryKey,
  getPriceListsGetQueryKey,
  usePriceListsArchive,
  usePriceListsCreate,
  usePriceListsDelete,
  usePriceListsPublish,
  usePriceListsReplace,
} from 'src/api/endpoints/price-lists/price-lists'

import type { PriceListDto, SavePriceListDto } from 'src/api/model'

// The list's writes: a draft is replaced, a published list is superseded by a new draft (POST with supersedesId).
// Every write re-reads the sport's lists (status, dates, supersededById) and the lists it touched; a saved list is
// put in the cache at once, so the form is clean as soon as the answer arrives.
export const usePriceListWrites = (list: PriceListDto) => {
  const queryClient = useQueryClient()
  const create = usePriceListsCreate()
  const replace = usePriceListsReplace()
  const publish = usePriceListsPublish()
  const remove = usePriceListsDelete()
  const archive = usePriceListsArchive()

  const refresh = (...ids: (string | null)[]) => {
    const keys = [getPriceListsGetAllQueryKey(), ...ids.flatMap((id) => (id ? [getPriceListsGetQueryKey(id)] : []))]
    return Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
  }
  const cache = (saved: PriceListDto) => {
    queryClient.setQueryData(getPriceListsGetQueryKey(saved.id), saved)
    return saved
  }
  // The caller moves on once the lists are re-read, so a deleted draft or a new one is never chosen from stale data.
  const settle = <T>(promise: Promise<T>, ...ids: (string | null)[]) => promise.finally(() => refresh(...ids))

  return {
    pending: create.isPending || replace.isPending || publish.isPending || remove.isPending || archive.isPending,
    save: (data: SavePriceListDto) =>
      list.status === 'draft'
        ? settle(replace.mutateAsync({ priceListId: list.id, data }).then(cache), list.id)
        : settle(
            create.mutateAsync({ data: { ...data, activityId: list.activityId, supersedesId: list.id } }).then(cache),
            list.id,
          ),
    publish: (priceListId: string, supersedesId: string | null) =>
      settle(publish.mutateAsync({ priceListId }).then(cache), priceListId, supersedesId),
    remove: () => settle(remove.mutateAsync({ priceListId: list.id }), list.supersedesId),
    archive: () => settle(archive.mutateAsync({ priceListId: list.id }).then(cache), list.id),
  }
}
