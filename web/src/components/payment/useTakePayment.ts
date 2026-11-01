import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { deskPaymentsPreview, useDeskPaymentsGetDue, useDeskPaymentsRecord } from 'src/api/endpoints/payments/payments'
import { useDebouncedValue } from 'src/common/useDebouncedValue'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'
import { moneyInput, parseMoney } from 'src/utils/money'

import { DESK_TENDER_TILES } from './deskTenders'
import { allocateItems, type AmountEdit, dueKey, sumDue, tenderAmounts, typedEdits } from './takePaymentDraft'
import { useTakePaymentRefresh } from './useTakePaymentRefresh'

import type { DeskPaymentPreviewReqDto, DeskPaymentsGetDueParams, DeskTender } from 'src/api/model'

const PREVIEW_DEBOUNCE_MS = 200
const TAKES_TENDERED = new Set(DESK_TENDER_TILES.filter((tile) => tile.takesTendered).map((tile) => tile.tender))

type TakePaymentOptions = { open: boolean; query: DeskPaymentsGetDueParams }

// One open of the dialog: everything outstanding preselected, how the sum is split, and every figure that counts from
// the api's preview. The page works out only what it asks about (XC-8).
export const useTakePayment = ({ open, query }: TakePaymentOptions) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useTakePaymentRefresh()
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set())
  const [picked, setPicked] = useState<ReadonlySet<DeskTender>>(new Set(['cash']))
  const [edits, setEdits] = useState<readonly AmountEdit[]>([])
  const [tendered, setTendered] = useState('')
  const [refusal, setRefusal] = useState<'nothing_due' | 'company_incomplete' | null>(null)
  const [creditShortMinor, setCreditShortMinor] = useState<number | null>(null)
  const inFlight = useRef(false)

  const due = useDeskPaymentsGetDue(query, { query: { enabled: open, refetchOnMount: 'always' } })
  const items = due.data?.items ?? []
  const chosen = items.filter((item) => !unchecked.has(dueKey(item)))
  const totalMinor = sumDue(chosen)
  // Null for an anonymised person, who has no tile (credit design §8.3); nothing to draw leaves the tile unpickable.
  const creditMinor = due.data === undefined ? 0 : due.data.creditAvailableMinor
  const tiles = DESK_TENDER_TILES.filter((tile) => tile.tender !== 'credit' || creditMinor !== null)
  const tenders = tiles
    .map((tile) => tile.tender)
    .filter((tender) => picked.has(tender) && (tender !== 'credit' || (creditMinor ?? 0) > 0))
  const amounts = tenderAmounts(tenders, totalMinor, edits, creditMinor ?? 0)
  const typed = typedEdits(tenders, edits)
  const paidMinor = amounts.reduce((sum, { amountMinor }) => sum + amountMinor, 0)
  const above = paidMinor > totalMinor
  const creditAbove = (amounts.find((row) => row.tender === 'credit')?.amountMinor ?? 0) > (creditMinor ?? 0)
  const tenderedMinor = parseMoney(tendered) ?? 0

  const request: DeskPaymentPreviewReqDto | null =
    paidMinor > 0 && !above && !creditAbove
      ? {
          items: allocateItems(chosen, paidMinor),
          tenders: amounts
            .filter(({ amountMinor }) => amountMinor > 0)
            .map(({ tender, amountMinor }) => ({
              tender,
              amountMinor,
              ...(TAKES_TENDERED.has(tender) && tenderedMinor > 0 && { tenderedMinor }),
            })),
        }
      : null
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
  const previewOf = (tender: DeskTender) => answer?.tenders.find((row) => row.tender === tender) ?? null
  const tooLittle =
    answer?.tenders.some((row) => TAKES_TENDERED.has(row.tender) && tenderedMinor > 0 && row.changeMinor === null) ===
    true

  const record = useDeskPaymentsRecord({
    mutation: {
      onSuccess: (_answer, { data }) => {
        const paid = data.items.flatMap((item) => (item.bookingId === null ? [] : [item.bookingId]))
        refresh([...paid, ...(query.bookingId === undefined ? [] : [query.bookingId])], due.data?.customer.id ?? null)
      },
    },
  })

  const canSubmit = request !== null && answer !== null && !tooLittle && refusal !== 'company_incomplete'

  const clearDraft = () => {
    setEdits([])
    setTendered('')
  }

  return {
    due,
    items,
    customer: due.data?.customer ?? null,
    isChecked: (key: string) => !unchecked.has(key),
    toggleItem: (key: string) => {
      const next = new Set(unchecked)
      if (!next.delete(key)) next.add(key)
      setUnchecked(next)
      clearDraft()
      setRefusal(null)
      setCreditShortMinor(null)
    },
    tenders,
    tiles,
    creditMinor,
    creditAbove,
    creditShortMinor,
    isPicked: (tender: DeskTender) => tenders.includes(tender),
    toggleTender: (tender: DeskTender) => {
      const next = new Set(picked)
      if (!next.delete(tender)) next.add(tender)
      setPicked(next)
    },
    // What an amount field shows: what was typed, or the api's figure for the sum (a rounded one reads rounded).
    amountText: (tender: DeskTender) => {
      const edit = typed.find((row) => row.tender === tender)
      if (edit) return edit.text
      const amountMinor = amounts.find((row) => row.tender === tender)?.amountMinor ?? 0
      if (amountMinor === 0) return ''
      return moneyInput(previewOf(tender)?.amountMinor ?? amountMinor, i18n.language)
    },
    editAmount: (tender: DeskTender, text: string) => {
      setEdits([...edits.filter((row) => row.tender !== tender), { tender, text, amountMinor: parseMoney(text) ?? 0 }])
    },
    tendered,
    setTendered,
    previewOf,
    above,
    tooLittle,
    restMinor: above ? 0 : totalMinor - paidMinor,
    previewFailed: preview.isError,
    // The sum on the button: what the drawer really takes, kept while the next answer is on its way.
    takingMinor:
      request === null ? null : (preview.data?.tenders.reduce((sum, row) => sum + row.amountMinor, 0) ?? null),
    canSubmit,
    refusal,
    saved: record.data ?? null,
    saving: record.isPending,
    submit: () => {
      if (request === null || !canSubmit || inFlight.current || record.data) return
      inFlight.current = true
      record.mutate(
        { data: { clientRequestId, ...request } },
        {
          onError: (error) => {
            const code = apiErrorCode(error)
            if (code === 'CREDIT_INSUFFICIENT') {
              setCreditShortMinor(Number(apiErrorDetails(error)[0] ?? 0))
              clearDraft()
              void due.refetch()
            } else if (code === 'CREDIT_UNAVAILABLE') {
              enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
              clearDraft()
              void due.refetch()
            } else if (code === 'NOTHING_DUE') {
              setRefusal('nothing_due')
              clearDraft()
              void due.refetch()
            } else if (code === 'COMPANY_INCOMPLETE') {
              setRefusal('company_incomplete')
            } else {
              enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
            }
          },
          onSettled: () => {
            inFlight.current = false
          },
        },
      )
    },
  }
}

export type TakePayment = ReturnType<typeof useTakePayment>
