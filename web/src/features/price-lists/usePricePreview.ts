import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { getPriceListsPreviewMutationKey, priceListsPreview } from 'src/api/endpoints/price-lists/price-lists'
import { useDebouncedValue } from 'src/common/useDebouncedValue'

import type { PricePreviewRequestDto } from 'src/api/model'

const PREVIEW_DEBOUNCE_MS = 300

// PRC-9: the server prices the unsaved form for one slot; a read over the POST route, asked 300 ms after the last
// change. Meanwhile the last answer stays (the figure glides from it) but `settling` says it is not the current one;
// no request (an invalid form, no court) keeps nothing.
export const usePricePreview = (request: PricePreviewRequestDto | null) => {
  const current = request === null ? '' : JSON.stringify(request)
  const key = useDebouncedValue(current, PREVIEW_DEBOUNCE_MS)
  const query = useQuery({
    queryKey: [...getPriceListsPreviewMutationKey(), key],
    queryFn: ({ signal }) => priceListsPreview(JSON.parse(key) as PricePreviewRequestDto, signal),
    enabled: key !== '',
    placeholderData: request === null ? undefined : keepPreviousData,
  })
  return { ...query, settling: query.isPlaceholderData || key !== current }
}
