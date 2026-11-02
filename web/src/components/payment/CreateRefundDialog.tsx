import { useState } from 'react'
import { useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import {
  getDailyPaymentsGetQueryKey,
  getDeskPaymentsGetOpenItemsQueryKey,
  getDeskPaymentsGetQueryKey,
  getRefundsQueueGetAllQueryKey,
  useDeskPaymentsGet,
  useRefundsCreate,
  useRefundsPreview,
} from 'src/api/endpoints/payments/payments'
import { useCentre, useCentreModules } from 'src/centre/useCentre'
import { useCurrencySign, useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { StrikeCard } from 'src/components/booking-fees/FeeDialogParts.styles'
import { CaptionError } from 'src/components/CaptionError'
import { formatDayMonth } from 'src/components/date/dateFormat'
import { dayjs } from 'src/components/date/dayjs'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { useOpenKey } from 'src/components/useOpenKey'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'
import { wallClock } from 'src/utils/localTime'
import { moneyInput, parseMoney } from 'src/utils/money'

import { AmountField } from './AmountField'
import { RefundReasonFields, RefundTargetField } from './RefundChoiceFields'
import { Section } from './TakePayment.styles'
import { useBookingStillRuns } from './useBookingStillRuns'
import { useRefundChoice } from './useRefundChoice'

import type { DeskPaymentDto, Tender } from 'src/api/model'

const TENDER_LINE: Partial<Record<Tender, string>> = {
  gateway: 'refundFields.toGateway',
  cash: 'refundFields.toCash',
  card_terminal: 'refundFields.toTerminal',
}

export type RefundRequest = {
  paymentId: string
  // "Vrátit znovu" starts from the failed refund's amount.
  amountMinor?: number
}

type FormProps = {
  payment: DeskPaymentDto
  amountMinor: number | undefined
  open: boolean
  onClose: () => void
}

const RefundForm = ({ payment, amountMinor, open, onClose }: FormProps) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const money = useMoney()
  const sign = useCurrencySign()
  const { timezone } = useCentre()
  const queryClient = useQueryClient()
  const beat = useConfirmBeat()
  const { credit: creditOn } = useCentreModules()
  const creditAllowed = creditOn && !payment.customer.anonymised
  const choice = useRefundChoice({ target: 'original_method', creditAllowed, closure: false })
  const target = useWatch({ control: choice.control, name: 'target' })
  const [limitMinor, setLimitMinor] = useState(payment.refundableMinor)
  const [text, setText] = useState(moneyInput(Math.min(amountMinor ?? limitMinor, limitMinor), i18n.language))
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const running = useBookingStillRuns(payment)
  const create = useRefundsCreate()
  const typed = parseMoney(text)
  const tooLarge = typed !== null && typed > limitMinor
  const valid = typed !== null && typed > 0 && !tooLarge
  const nothing = limitMinor <= 0
  // Credit money only ever goes back to credit (credit design §2.4), so there is no target to choose.
  const creditMoney = payment.tender === 'credit'
  // Cash is handed over in whole coins, which only the server rounds; until it has answered, no figure is shown for it.
  const rounds = payment.tender === 'cash' && target !== 'credit'
  const preview = useRefundsPreview(
    payment.id,
    { amountMinor: typed ?? 0, target },
    { query: { enabled: valid && rounds } },
  )
  const handedOver = rounds ? preview.data?.handedOverMinor : (typed ?? undefined)
  const lineKey = target === 'credit' || creditMoney ? 'refundFields.toCredit' : TENDER_LINE[payment.tender]
  const refresh = () => {
    for (const queryKey of [
      getDailyPaymentsGetQueryKey(),
      getDeskPaymentsGetOpenItemsQueryKey(),
      getDeskPaymentsGetQueryKey(payment.id),
      getRefundsQueueGetAllQueryKey(),
    ])
      void queryClient.invalidateQueries({ queryKey })
  }
  const paidOn =
    payment.paidAt === null ? null : formatDayMonth(dayjs(wallClock(payment.paidAt, timezone).date), i18n.language)
  const receipt = payment.documents.find((document) => document.kind === 'receipt')
  const head = [
    t('createRefund.payment', { amount: money(payment.amountMinor) }),
    paidOn,
    t(`createRefund.tender.${payment.tender}`),
  ]
    .filter(Boolean)
    .join(' · ')
  const limit = t('createRefund.limit', { amount: money(limitMinor) })
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('createRefund.title')}
      titleNote={
        <Typography variant="caption" component="span">
          {payment.customer.anonymised ? t('takePayment.anonymised') : payment.customer.name}
        </Typography>
      }
      sheetOnPhone
      noSubmit={nothing}
      onSubmit={(event) => {
        event.preventDefault()
        if (!valid) return
        choice.confirm((refund) => {
          create.mutate(
            { paymentId: payment.id, data: { clientRequestId, amountMinor: typed, ...refund } },
            {
              onSuccess: () => {
                refresh()
                beat.play(onClose)
              },
              onError: (error) => {
                refresh()
                const refundable = Number(apiErrorDetails(error)[0])
                const code = apiErrorCode(error)
                if (code === 'REFUND_TOO_LARGE' && Number.isInteger(refundable)) {
                  setLimitMinor(refundable)
                  return
                }
                // Part of a payment in test money: the real part is the limit. None of it: the message says why.
                if (code === 'REFUND_TEST_MONEY' && refundable > 0) {
                  setLimitMinor(refundable)
                  return
                }
                enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
              },
            },
          )
        })
      }}
      submitLabel={
        valid && handedOver !== undefined
          ? t('createRefund.submit', { amount: money(handedOver) })
          : t('createRefund.submitPlain')
      }
      submitting={create.isPending}
      submitDisabled={!valid}
      doneLabel={t('createRefund.done')}
      done={beat.done}
    >
      <StrikeCard>
        <Typography variant="subtitle1" component="p" className="tnum">
          {head}
        </Typography>
        <Typography variant="caption" component="p" className="tnum">
          {receipt ? `${receipt.number} · ${limit}` : limit}
        </Typography>
      </StrikeCard>
      {nothing ? (
        <Typography variant="body1">{t('createRefund.nothing')}</Typography>
      ) : (
        <>
          <Section>
            <AmountField
              label={t('createRefund.amount')}
              value={text}
              unit={sign}
              invalid={tooLarge}
              onChange={setText}
            />
            {tooLarge && <CaptionError>{t('createRefund.tooLarge', { amount: money(limitMinor) })}</CaptionError>}
          </Section>
          {creditAllowed && !creditMoney && <RefundTargetField choice={choice} onSurface />}
          {valid && lineKey && handedOver !== undefined && (
            <Typography variant="body1" color="text.secondary" className="tnum">
              {t(lineKey, { amount: money(handedOver) })}
            </Typography>
          )}
          <RefundReasonFields choice={choice} onSurface />
          {running && <Typography variant="caption">{t('createRefund.running')}</Typography>}
        </>
      )}
    </AppDialog>
  )
}

const FailedDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const { t } = useTranslation()
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('createRefund.title')}
      sheetOnPhone
      noSubmit
      onSubmit={(event) => {
        event.preventDefault()
      }}
      submitLabel={t('createRefund.submitPlain')}
      submitting={false}
    >
      <WarnNote>{t('createRefund.loadFailed')}</WarnNote>
    </AppDialog>
  )
}

type CreateRefundDialogProps = { request: RefundRequest | null; onClose: () => void }

// G-P4: money back from one payment, up to what the api says is refundable. Credit and the original payment as the policy's
// two targets; the correction of a mistyped desk payment and the re-issue after a failed refund are this same dialog.
export const CreateRefundDialog = ({ request, onClose }: CreateRefundDialogProps) => {
  const shown = useLastNonNull(request)
  const open = request !== null
  const opens = useOpenKey(open)
  const reading = useDeskPaymentsGet(shown?.paymentId ?? '', { query: { enabled: open && shown !== null } })
  if (!shown) return null
  const payment = reading.data?.id === shown.paymentId ? reading.data : undefined
  // It opens once the payment is here, so its fields never swap under a tap; the drawer has usually read it already.
  if (!payment) return reading.isError ? <FailedDialog open={open} onClose={onClose} /> : null
  return <RefundForm key={opens} payment={payment} amountMinor={shown.amountMinor} open={open} onClose={onClose} />
}
