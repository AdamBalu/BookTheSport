import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useDeskPaymentsGetDue, useDeskPaymentsRecord } from 'src/api/endpoints/payments/payments'
import { useCentreModules } from 'src/centre/useCentre'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'
import { parseMoney } from 'src/utils/money'

import { DESK_TENDER_TILES, deskTenderOn } from './deskTenders'
import {
  allocateItems,
  type AmountEdit,
  amountText,
  dueKey,
  sumDue,
  tenderAmounts,
  typedEdits,
} from './takePaymentDraft'
import { useDeskPassTiles } from './useDeskPassTiles'
import { useDeskPaymentPreview } from './useDeskPaymentPreview'
import { useTakePaymentRefresh } from './useTakePaymentRefresh'
import { useVoucherTender } from './useVoucherTender'

import type { DeskPaymentPreviewReqDto, DeskPaymentsGetDueParams, DeskTender } from 'src/api/model'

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
  const voucher = useVoucherTender()
  const modules = useCentreModules()
  const clearDraft = () => {
    setEdits([])
    setTendered('')
  }

  const due = useDeskPaymentsGetDue(query, { query: { enabled: open, refetchOnMount: 'always' } })
  const items = due.data?.items ?? []
  const chosen = items.filter((item) => !unchecked.has(dueKey(item)))
  const totalMinor = sumDue(chosen)
  // Null for an anonymised person, who has no tile (credit design §8.3); nothing to draw leaves the tile unpickable.
  const creditMinor = due.data === undefined ? 0 : due.data.creditAvailableMinor
  const tiles = DESK_TENDER_TILES.filter(
    (tile) => deskTenderOn(tile.tender, modules) && (tile.tender !== 'credit' || creditMinor !== null),
  )
  const tenders = tiles
    .map((tile) => tile.tender)
    .filter((tender) => picked.has(tender) && (tender !== 'credit' || (creditMinor ?? 0) > 0))
  const amounts = tenderAmounts(tenders, totalMinor, edits, {
    credit: creditMinor ?? 0,
    voucher: voucher.availableMinor,
  })
  const typed = typedEdits(tenders, edits)
  const paidMinor = amounts.reduce((sum, { amountMinor }) => sum + amountMinor, 0)
  const above = paidMinor > totalMinor
  const creditAbove = (amounts.find((row) => row.tender === 'credit')?.amountMinor ?? 0) > (creditMinor ?? 0)
  const voucherAbove =
    voucher.checked !== null &&
    (amounts.find((row) => row.tender === 'voucher')?.amountMinor ?? 0) > voucher.availableMinor
  const tenderedMinor = parseMoney(tendered) ?? 0

  const request: DeskPaymentPreviewReqDto | null =
    paidMinor > 0 && !above && !creditAbove && !voucherAbove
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
  const { preview, answer, previewOf } = useDeskPaymentPreview(request)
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

  const pass = useDeskPassTiles({
    items,
    onChanged: (bookingId) => {
      clearDraft()
      refresh([bookingId, ...(query.bookingId === undefined ? [] : [query.bookingId])], due.data?.customer.id ?? null)
    },
  })

  const canSubmit = request !== null && answer !== null && !tooLittle && refusal !== 'company_incomplete'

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
    pass,
    voucher,
    voucherAbove,
    // Picked, and no code checked yet: nothing it could say about the sum.
    voucherWaits: picked.has('voucher') && voucher.checked === null,
    checkVoucher: () => {
      voucher.verify((availableMinor) => {
        // G-V10: a voucher that holds less leaves the rest to the drawer.
        if (availableMinor < totalMinor && picked.size === 1) setPicked(new Set([...picked, 'cash']))
      })
    },
    isPicked: (tender: DeskTender) => tenders.includes(tender),
    toggleTender: (tender: DeskTender) => {
      const next = new Set(picked)
      if (!next.delete(tender)) next.add(tender)
      if (tender === 'voucher') {
        // G-V10: the code field stands alone until the voucher is checked; nothing typed in cash is lost by it.
        if (next.has('voucher') && next.size === 2 && next.has('cash') && typed.length === 0 && tendered === '')
          next.delete('cash')
        if (!next.has('voucher')) {
          voucher.remove()
          if (next.size === 0) next.add('cash')
        }
      }
      setPicked(next)
    },
    amountText: (tender: DeskTender) =>
      amountText(tender, typed, amounts, previewOf(tender)?.amountMinor, i18n.language),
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
        {
          data: {
            clientRequestId,
            ...request,
            tenders: request.tenders.map((tender) =>
              tender.tender === 'voucher' ? { ...tender, code: voucher.checked?.code } : tender,
            ),
          },
        },
        {
          onError: (error) => {
            const code = apiErrorCode(error)
            const [figure] = apiErrorDetails(error)
            if (code === 'PAYMENT_AMOUNT_MISMATCH' && voucher.checked !== null && figure !== undefined) {
              voucher.capAt(Number(figure))
              clearDraft()
            } else if (voucher.refused(code)) {
              clearDraft()
            } else if (code === 'CREDIT_INSUFFICIENT') {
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
