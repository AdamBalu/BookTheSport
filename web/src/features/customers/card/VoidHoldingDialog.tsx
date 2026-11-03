import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { useMe } from 'src/auth/useMe'
import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { CaptionError } from 'src/components/CaptionError'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { AmountField } from 'src/components/payment/AmountField'
import { mayRefund } from 'src/components/payment/mayRefund'
import { RefundFields } from 'src/components/payment/RefundFields'
import { Section } from 'src/components/payment/TakePayment.styles'
import { useRefundChoice } from 'src/components/payment/useRefundChoice'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { useOpenKey } from 'src/components/useOpenKey'
import { errorMessageKey } from 'src/utils/apiError'
import { currencySymbol } from 'src/utils/money'

import { UpcomingUsesNote } from './UpcomingUsesNote'
import { useHoldingsRefresh } from './useHoldingsRefresh'
import { useVoidHolding, type VoidRefusal } from './useVoidHolding'

import type { VoidTarget } from './holdingDialog'

// A voucher from the old system is nobody's: no customer, and no name in the title.
type VoidHoldingDialogProps = {
  customerId: string | null
  customerName?: string
  target: VoidTarget | null
  onClose: () => void
}

type BodyProps = Omit<VoidHoldingDialogProps, 'target'> & { open: boolean; target: VoidTarget }

const SENTENCE = { pass: 'holdings.void.passSentence', voucher: 'holdings.void.voucherSentence' } as const

const RefusalNote = ({ refusal }: { refusal: VoidRefusal }) => {
  const { t } = useTranslation()
  if (refusal.why === 'upcoming') return <UpcomingUsesNote bookingIds={refusal.bookingIds} />
  return <WarnNote>{t(`holdings.void.refused.${refusal.why}`)}</WarnNote>
}

const Body = ({ open, customerId, customerName, target, onClose }: BodyProps) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const money = useMoney()
  const { currency } = useCentre()
  const allowed = mayRefund(useMe().data?.staff)
  const refresh = useHoldingsRefresh(customerId)
  const beat = useConfirmBeat()
  const holding = useVoidHolding({ target, open, allowed })
  const imported = target.imported === true
  const choice = useRefundChoice({
    target: 'original_method',
    creditAllowed: !imported,
    closure: false,
    reasonOnly: imported,
  })
  const refusal = allowed ? holding.refusal : ({ why: 'denied' } as const)
  const membership = target.kind === 'membership'
  const finished = refusal !== null
  const { preview } = holding
  const split = preview ? { ...preview.refundSplit, voucherMinor: 0, importedMinor: 0 } : null
  const waiting = useSkeletonHold(holding.reading.isPending)
  const form = () => {
    if (waiting)
      return (
        <LateSkeleton>
          <Section aria-hidden>
            <Skeleton variant="rounded" height={72} />
          </Section>
        </LateSkeleton>
      )
    if (holding.reading.isError)
      return <WarnNote>{t(errorMessageKey(holding.reading.error, 'holdings.void.loadFailed'))}</WarnNote>
    if (imported)
      return (
        <>
          <Typography variant="body1">{t('holdings.void.importedSentence')}</Typography>
          <RefundFields amountMinor={0} split={null} creditAllowed={false} choice={choice} noTotal reasonOnly />
        </>
      )
    return (
      <>
        <Typography variant="body1" className="tnum">
          {target.kind === 'membership'
            ? t('holdings.void.membershipSentence')
            : t(SENTENCE[target.kind], { amount: money(holding.refundableMinor ?? 0) })}
        </Typography>
        {membership && (
          <Section>
            <AmountField
              label={t('holdings.void.amount')}
              value={holding.amountText}
              unit={currencySymbol(currency, i18n.language)}
              invalid={holding.aboveCap}
              onChange={holding.setAmountText}
            />
            <Typography variant="caption" component="p" className="tnum">
              {t('holdings.void.cap', { amount: money(holding.refundableMinor ?? 0) })}
            </Typography>
            {holding.aboveCap && <CaptionError>{t('errors.REFUND_TOO_LARGE')}</CaptionError>}
          </Section>
        )}
        <RefundFields amountMinor={holding.amountMinor ?? 0} split={split} creditAllowed choice={choice} noTotal />
      </>
    )
  }
  const title = t(imported ? 'holdings.void.importedTitle' : 'holdings.void.title')
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={title}
      titleNote={
        customerName === undefined ? undefined : (
          <Typography variant="caption" component="span">
            {customerName}
          </Typography>
        )
      }
      onSubmit={(event) => {
        event.preventDefault()
        choice.confirm((refund) => {
          holding.send(refund, {
            onSuccess: () => {
              beat.play(() => {
                refresh()
                onClose()
              })
            },
            onError: (error) => {
              enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
              refresh()
            },
          })
        })
      }}
      submitLabel={title}
      doneLabel={t(imported ? 'holdings.void.importedDone' : 'holdings.void.done')}
      done={beat.done}
      submitting={holding.saving}
      submitDisabled={!holding.canSubmit}
      noSubmit={finished}
      closeDisabled={holding.saving || beat.done}
      cancelLabel={finished ? t('common.action.close') : t('receptionBooking.action.back')}
      width={mockupTokens.receptionCalendar.dialogWidth}
      danger
      sheetOnPhone
    >
      <Typography variant="body1" className="tnum">
        {target.line}
      </Typography>
      {refusal ? <RefusalNote refusal={refusal} /> : form()}
    </AppDialog>
  )
}

// G-V9: the sentence carries the sum, the card only where it goes and why. Who may not refund, what can't be refunded
// and a pass with bookings still standing on it read as a refusal with only the way out.
export const VoidHoldingDialog = ({ target, ...props }: VoidHoldingDialogProps) => {
  const open = target !== null
  const shown = useLastNonNull(target)
  const opens = useOpenKey(open)
  if (shown === null) return null
  return <Body key={opens} {...props} open={open} target={shown} />
}
