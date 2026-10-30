import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { getPriceListsPreviewMutationKey, priceListsPreview } from 'src/api/endpoints/price-lists/price-lists'
import { useDebouncedValue } from 'src/common/useDebouncedValue'

import type { PricePreviewRequestDto } from 'src/api/model'

const PREVIEW_DEBOUNCE_MS = 300

// PRC-9: the server prices the unsaved form for one slot; a read over the POST route, asked 300 ms after the last
// change and keeping the last answer meanwhile (the figure glides from it).
export const usePricePreview = (request: PricePreviewRequestDto | null) => {
  const key = useDebouncedValue(request === null ? '' : JSON.stringify(request), PREVIEW_DEBOUNCE_MS)
  return useQuery({
    queryKey: [...getPriceListsPreviewMutationKey(), key],
    queryFn: ({ signal }) => priceListsPreview(JSON.parse(key) as PricePreviewRequestDto, signal),
    enabled: key !== '',
    placeholderData: keepPreviousData,
  })
}
