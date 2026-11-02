import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import {
  getReceptionHoldingsGetOfCustomerQueryKey,
  useReceptionHoldingsGetDeskDates,
  useReceptionHoldingsGetOfCustomer,
  useReceptionHoldingsGetShop,
} from 'src/api/endpoints/holdings/holdings'
import { useProductSalesSell } from 'src/api/endpoints/payments/payments'
import { useCentreModules } from 'src/centre/useCentre'
import { useCreditRefresh } from 'src/components/credit/useCreditRefresh'
import { DESK_TENDER_TILES, deskTenderOn } from 'src/components/payment/deskTenders'
import { type AmountEdit, amountText, tenderAmounts, typedEdits } from 'src/components/payment/takePaymentDraft'
import { useDeskPaymentPreview } from 'src/components/payment/useDeskPaymentPreview'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'
import { parseMoney } from 'src/utils/money'

import type {
  CentreModulesDto,
  DeskPaymentPreviewReqDto,
  DeskTender,
  ProductSaleTender,
  ShopProductDto,
} from 'src/api/model'

type ProductSaleOptions = {
  open: boolean
  customerId: string
  // What credit can draw, or null where the card has no credit to read.
  creditMinor: number | null
  onSold?: () => void
}

const RENDER_POLL_MS = 3000

const isSaleTender = (tender: DeskTender): tender is ProductSaleTender => tender !== 'voucher'

const kindOn = ({ kind }: ShopProductDto, { passes, vouchers }: CentreModulesDto) =>
  kind === 'gift_voucher' ? vouchers : passes

// One open of the dialog (G-V9): the chosen product's price is the sum, split across the methods as in "Přijmout platbu",
// its rounding and change from the same preview. A sale is paid on the spot: nothing else is offered.
export const useProductSale = ({ open, customerId, creditMinor, onSold }: ProductSaleOptions) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const refreshCredit = useCreditRefresh(customerId)
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [chosenId, setChosenId] = useState<string | null>(null)
  const [pickedStart, setPickedStart] = useState<string | null>(null)
  const [picked, setPicked] = useState<ReadonlySet<DeskTender>>(new Set(['cash']))
  const [edits, setEdits] = useState<readonly AmountEdit[]>([])
  const [tendered, setTendered] = useState('')
  const [refusal, setRefusal] = useState<'company_incomplete' | 'not_on_sale' | null>(null)
  const [creditShortMinor, setCreditShortMinor] = useState<number | null>(null)
  const inFlight = useRef(false)
  const modules = useCentreModules()
  const sells = open && (modules.passes || modules.vouchers)

  const shop = useReceptionHoldingsGetShop({ query: { enabled: sells, refetchOnMount: 'always' } })
  const products = (shop.data ?? []).filter((candidate) => kindOn(candidate, modules))
  const product = products.find(({ id }) => id === chosenId) ?? null
  // "Platí od": today unless staff pick another day. A voucher has none.
  const validFrom = product?.startChoice ? (pickedStart ?? product.startChoice.earliest) : null
  const dates = useReceptionHoldingsGetDeskDates(
    product?.id ?? '',
    { validFrom: validFrom ?? '', customerId },
    { query: { enabled: validFrom !== null, placeholderData: keepPreviousData } },
  )

  const sell = useProductSalesSell()
  const saved = sell.data ?? null
  const preparing = saved?.voucher?.state === 'preparing'
  const holdings = useReceptionHoldingsGetOfCustomer(customerId, {
    query: {
      enabled: sells,
      // The desk prepares a voucher right after the commit; the print button replaces the line when it is done.
      refetchInterval: ({ state }) =>
        preparing && state.data?.vouchers.find(({ id }) => id === saved.voucher?.id)?.state === 'preparing'
          ? RENDER_POLL_MS
          : false,
    },
  })

  const tiles = DESK_TENDER_TILES.filter(
    ({ tender }) =>
      isSaleTender(tender) &&
      deskTenderOn(tender, modules) &&
      (tender !== 'credit' || (creditMinor !== null && product?.kind !== 'gift_voucher')),
  )
  const tenders = tiles
    .map((tile) => tile.tender)
    .filter((tender) => picked.has(tender) && (tender !== 'credit' || (creditMinor ?? 0) > 0))
  const priceMinor = product?.priceMinor ?? 0
  const amounts = tenderAmounts(tenders, priceMinor, edits, { credit: creditMinor ?? 0, voucher: 0 })
  const typed = typedEdits(tenders, edits)
  const paidMinor = amounts.reduce((sum, { amountMinor }) => sum + amountMinor, 0)
  const above = paidMinor > priceMinor
  const creditAbove = (amounts.find((row) => row.tender === 'credit')?.amountMinor ?? 0) > (creditMinor ?? 0)
  const tenderedMinor = parseMoney(tendered) ?? 0
  const saleTenders = amounts.flatMap(({ tender, amountMinor }) =>
    amountMinor > 0 && isSaleTender(tender)
      ? [{ tender, amountMinor, ...(tender === 'cash' && tenderedMinor > 0 && { tenderedMinor }) }]
      : [],
  )
  // The preview reads only the sums, and a sale has no due part before it exists: the product's id stands in for one.
  const request: DeskPaymentPreviewReqDto | null =
    product !== null && priceMinor > 0 && paidMinor === priceMinor && !creditAbove
      ? {
          items: [{ duePartId: product.id, bookingId: null, amountMinor: priceMinor }],
          tenders: saleTenders,
        }
      : null
  const { preview, answer, previewOf } = useDeskPaymentPreview(request)
  const tooLittle =
    answer?.tenders.some((row) => row.tender === 'cash' && tenderedMinor > 0 && row.changeMinor === null) === true
  const canSubmit = request !== null && answer !== null && !tooLittle && refusal !== 'company_incomplete'

  const clearDraft = () => {
    setEdits([])
    setTendered('')
  }

  return {
    shop,
    products,
    product,
    holdings: holdings.data ?? null,
    validFrom,
    dates: validFrom === null ? null : (dates.data ?? null),
    pickStart: setPickedStart,
    choose: (productId: string) => {
      setChosenId(productId)
      setPickedStart(null)
      clearDraft()
      setRefusal(null)
      setCreditShortMinor(null)
    },
    tiles,
    tenders,
    isPicked: (tender: DeskTender) => tenders.includes(tender),
    toggleTender: (tender: DeskTender) => {
      const next = new Set(picked)
      if (!next.delete(tender)) next.add(tender)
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
    creditAbove,
    tooLittle,
    restMinor: above ? 0 : priceMinor - paidMinor,
    previewFailed: preview.isError,
    // The sum on the button: what really goes through, kept while the next answer is on its way.
    takingMinor:
      product === null
        ? null
        : request === null
          ? priceMinor
          : (preview.data?.tenders.reduce((sum, row) => sum + row.amountMinor, 0) ?? priceMinor),
    canSubmit,
    refusal,
    creditShortMinor,
    saved,
    saving: sell.isPending,
    submit: () => {
      if (request === null || product === null || !canSubmit || inFlight.current || sell.data) return
      inFlight.current = true
      sell.mutate(
        {
          data: {
            clientRequestId,
            customerId,
            productId: product.id,
            tenders: saleTenders,
            ...(validFrom !== null && { validFrom }),
          },
        },
        {
          onSuccess: () => {
            refreshCredit()
            void queryClient.invalidateQueries({ queryKey: getReceptionHoldingsGetOfCustomerQueryKey(customerId) })
            onSold?.()
          },
          onError: (error) => {
            const code = apiErrorCode(error)
            if (code === 'COMPANY_INCOMPLETE') {
              setRefusal('company_incomplete')
            } else if (code === 'PRODUCT_NOT_ON_SALE') {
              setRefusal('not_on_sale')
              setChosenId(null)
              clearDraft()
              void shop.refetch()
            } else if (code === 'CREDIT_INSUFFICIENT') {
              setCreditShortMinor(Number(apiErrorDetails(error)[0] ?? 0))
              clearDraft()
              refreshCredit()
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

export type ProductSale = ReturnType<typeof useProductSale>
