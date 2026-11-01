import { type SubmitEventHandler, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import {
  useReceptionBookingsGet,
  useReceptionBookingsMove,
} from 'src/api/endpoints/reception-bookings/reception-bookings'
import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { PassUsesLine } from 'src/components/booking-fees/FeeDialogParts'
import { usePanelRefresh } from 'src/components/booking-fees/usePanelRefresh'
import { AlertIcon, ArrowRightIcon, ClockIcon } from 'src/components/icons/icons'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { Notice } from 'src/components/Notice'
import { RefundFields } from 'src/components/payment/RefundFields'
import { useRefundChoice } from 'src/components/payment/useRefundChoice'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'
import { formatBookingWhen } from 'src/utils/bookingFormat'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { MoneyRow, MoneyRows, NewPrice, RouteCard, RouteLine } from './MoveConfirmDialog.styles'
import { movingMinutes } from './moveMode.types'

import type { MoveTarget, MovingBooking } from './moveMode.types'
import type { MovePreviewDto, RefundChoiceDto } from 'src/api/model'

type MoveConfirmDialogProps = {
  moving: MovingBooking | null
  target: MoveTarget | null
  preview: MovePreviewDto | null
  onBack: () => void
  onDone: () => void
  // The target went while the dialog was open (SLOT_TAKEN): back to picking, the grid refreshed.
  onTaken: (target: MoveTarget) => void
  // Someone else changed the booking (BOOKING_CHANGED): out of move mode, the panel says so.
  onChanged: (bookingId: string) => void
  onRepreview: () => void
}

// G-R20, G-P3: from → to, the price difference and the new price gliding; a difference going back asks where and why,
// or is refused before it is confirmed without the permission.
export const MoveConfirmDialog = ({
  moving,
  target,
  preview,
  onBack,
  onDone,
  onTaken,
  onChanged,
  onRepreview,
}: MoveConfirmDialogProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { enqueueSnackbar } = useSnackbar()
  const { written, reload } = usePanelRefresh()
  const mutation = useReceptionBookingsMove()
  const beat = useConfirmBeat()
  const [refused, setRefused] = useState<'denied' | 'unavailable' | null>(null)
  const [changedTotal, setChangedTotal] = useState<number | null>(null)
  const open = preview !== null && moving !== null && target !== null
  // What the dialog shows stays drawn while it closes.
  const lastMoving = useLastNonNull(moving)
  const lastTarget = useLastNonNull(target)
  const answer = useLastNonNull(preview)
  const { data: panel } = useReceptionBookingsGet(lastMoving?.id ?? '', { query: { enabled: open } })
  const passUse = panel?.passUse ?? null
  const choice = useRefundChoice({
    target: answer?.refundTarget ?? 'credit',
    creditAllowed: answer?.refundCreditAllowed ?? false,
    closure: false,
  })
  if (!lastMoving || !lastTarget || !answer) return null
  const shown = { moving: lastMoving, target: lastTarget }

  const leave = (then: () => void) => {
    setRefused(null)
    choice.reset()
    setChangedTotal(null)
    then()
  }

  const send = (refund?: RefundChoiceDto) => {
    mutation.mutate(
      {
        bookingId: shown.moving.id,
        data: {
          resourceId: shown.target.resourceId,
          startsAt: shown.target.startsAt,
          minutes: movingMinutes(shown.moving),
          expectedFingerprint: answer.fingerprint,
          expectedVersion: shown.moving.version,
          ...(refund && { refund }),
        },
      },
      {
        onSuccess: (booking) => {
          beat.play(() => {
            written(booking)
            leave(onDone)
          })
        },
        onError: (error) => {
          const code = apiErrorCode(error)
          if (code === 'SLOT_TAKEN' || code === 'SLOT_UNAVAILABLE') {
            leave(() => {
              onTaken(shown.target)
            })
          } else if (code === 'BOOKING_CHANGED') {
            leave(() => {
              onChanged(shown.moving.id)
            })
          } else if (code === 'PRICE_CHANGED') {
            const [total] = apiErrorDetails(error)
            setChangedTotal(total === undefined ? null : Number(total))
            onRepreview()
          } else if (code === 'REFUND_UNAVAILABLE') {
            setRefused('unavailable')
          } else if (code === 'FORBIDDEN') {
            setRefused('denied')
          } else {
            enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
            reload(shown.moving.id)
            leave(onBack)
          }
        },
      },
    )
  }

  const refunds = answer.refundMinor > 0
  const onSubmit: SubmitEventHandler<HTMLFormElement> = (event) => {
    event.preventDefault()
    if (refunds) choice.confirm(send)
    else send()
  }

  const refundLocked = refused !== null || (refunds && !answer.refundAllowed)
  const difference = () => {
    if (answer.differenceMinor === 0) return t('receptionBooking.move.samePrice')
    const amount = money(Math.abs(answer.differenceMinor))
    return answer.differenceMinor > 0
      ? t('receptionBooking.move.toPay', { amount })
      : t('receptionBooking.move.less', { amount })
  }

  return (
    <AppDialog
      open={open}
      onClose={() => {
        leave(onBack)
      }}
      title={t('receptionBooking.move.title')}
      onSubmit={onSubmit}
      submitLabel={t('receptionBooking.move.submit')}
      doneLabel={t('receptionBooking.move.done')}
      done={beat.done}
      submitting={mutation.isPending}
      noSubmit={refundLocked}
      closeDisabled={mutation.isPending || beat.done}
      cancelLabel={t('receptionBooking.action.back')}
      width={mockupTokens.receptionCalendar.dialogWidth}
      sheetOnPhone
    >
      <RouteCard>
        <RouteLine>
          <ClockIcon />
          <div>
            <Typography variant="caption" component="p">
              {t('receptionBooking.move.from')}
            </Typography>
            <p className="tnum">
              {t('receptionBooking.move.place', {
                when: formatBookingWhen(
                  shown.moving.date,
                  shown.moving.startMinute,
                  shown.moving.endMinute,
                  i18n.language,
                ),
                place: shown.moving.resourceName,
              })}
            </p>
          </div>
        </RouteLine>
        <RouteLine accent>
          <ArrowRightIcon />
          <div>
            <Typography variant="caption" component="p">
              {t('receptionBooking.move.to')}
            </Typography>
            <Typography variant="subtitle1" className="tnum">
              {t('receptionBooking.move.place', {
                when: formatBookingWhen(
                  answer.target.date,
                  answer.target.startMinute,
                  answer.target.endMinute,
                  i18n.language,
                ),
                place: answer.target.resourceName,
              })}
            </Typography>
          </div>
        </RouteLine>
      </RouteCard>
      {passUse ? (
        <MoneyRows>
          <MoneyRow>
            <span className="muted">{t('receptionBooking.move.newPrice')}</span>
            <span className="tnum">{money(answer.toTotalMinor)}</span>
          </MoneyRow>
          {answer.passAfterMove && (
            <MoneyRow>
              <span className="muted">{t('holdings.afterMove')}</span>
              <span className="tnum">{t('holdings.uses', { count: answer.passAfterMove.uses })}</span>
            </MoneyRow>
          )}
          <MoneyRow>
            <Typography variant="subtitle1" component="span">
              {t('holdings.leftToPay')}
            </Typography>
            <Typography variant="subtitle1" component="span" className="tnum">
              {money(answer.outstandingAfterMinor)}
            </Typography>
          </MoneyRow>
          {answer.passAfterMove === null && <PassUsesLine returned={passUse.uses} kept={0} />}
        </MoneyRows>
      ) : (
        <>
          <MoneyRows>
            <MoneyRow>
              <span className="muted">{t('receptionBooking.move.oldPrice')}</span>
              <span className="tnum">{money(answer.fromTotalMinor)}</span>
            </MoneyRow>
            {answer.settledMinor > 0 && (
              <MoneyRow>
                <span className="muted">{t('receptionBooking.panel.paid')}</span>
                <span className="tnum">{money(answer.settledMinor)}</span>
              </MoneyRow>
            )}
            <MoneyRow>
              <Typography variant="subtitle1" component="span">
                {t('receptionBooking.move.difference')}
              </Typography>
              <Typography variant="subtitle1" component="span" className="tnum">
                {difference()}
              </Typography>
            </MoneyRow>
          </MoneyRows>
          <NewPrice>
            <Typography variant="caption" component="p">
              {t('receptionBooking.move.newPrice')}
            </Typography>
            <Typography variant="figure">
              <NumberGlide
                value={answer.toTotalMinor}
                from={answer.fromTotalMinor}
                format={money}
                step={MINOR_PER_MAJOR}
              />
            </Typography>
          </NewPrice>
        </>
      )}
      {changedTotal !== null && (
        <Notice tone="caution">
          <AlertIcon />
          <span>{t('receptionBooking.move.priceChanged', { amount: money(changedTotal) })}</span>
        </Notice>
      )}
      {refundLocked ? (
        <Notice tone="caution">
          <AlertIcon />
          <span>
            {t(
              refused === 'unavailable' ? 'receptionBooking.refundUnavailable' : 'receptionBooking.move.refundLocked',
              {
                amount: money(refunds ? answer.refundMinor : -answer.differenceMinor),
              },
            )}
          </span>
        </Notice>
      ) : (
        refunds && (
          <RefundFields
            amountMinor={answer.refundMinor}
            split={answer.refundSplit}
            creditAllowed={answer.refundCreditAllowed}
            choice={choice}
          />
        )
      )}
    </AppDialog>
  )
}
