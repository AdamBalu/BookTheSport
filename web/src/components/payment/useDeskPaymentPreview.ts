import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { deskPaymentsPreview } from 'src/api/endpoints/payments/payments'
import { useDebouncedValue } from 'src/common/useDebouncedValue'

import type { DeskPaymentPreviewReqDto, DeskTender } from 'src/api/model'

const PREVIEW_DEBOUNCE_MS = 200

// The api's rounding and change for what is typed; the page works out only what it asks about (XC-8).
export const useDeskPaymentPreview = (request: DeskPaymentPreviewReqDto | null) => {
  const requested = request && JSON.stringify(request)
  const settled = useDebouncedValue(requested, PREVIEW_DEBOUNCE_MS)
  const preview = useQuery({
    queryKey: ['/reception/payments/preview', settled],
    queryFn: ({ signal }) => deskPaymentsPreview(JSON.parse(settled ?? '{}') as DeskPaymentPreviewReqDto, signal),
    enabled: settled !== null && requested !== null,
    placeholderData: keepPreviousData,
  })
  // The answer is for what is typed now, not for what was typed before it.
  const answer = settled === requested && !preview.isPlaceholderData ? (preview.data ?? null) : null
  return {
    preview,
    answer,
    previewOf: (tender: DeskTender) => answer?.tenders.find((row) => row.tender === tender) ?? null,
  }
}
