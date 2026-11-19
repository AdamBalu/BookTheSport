import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { CashIcon, CheckIcon } from 'src/components/icons/icons'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { useOpenKey } from 'src/components/useOpenKey'

import { sumDue } from './takePaymentDraft'
import { TakePaymentForm, TakePaymentSkeleton } from './TakePaymentForm'
import { CoveredBookings } from './TakePaymentPasses'
import { TakePaymentSaved } from './TakePaymentSaved'
import { useTakePayment } from './useTakePayment'

import type { DeskPaymentsGetDueParams } from 'src/api/model'

type TakePaymentDialogProps = {
  // Whose money: a booking, an order or a customer; null keeps it closed.
  query: DeskPaymentsGetDueParams | null
  // What the button that opens it named as overdue; the list can hold more, due later.
  overdueMinor?: number
  onClose: () => void
  // Closed after recording: a screen that shows the money reads it again.
  onPaid?: () => void
}

type BodyProps = Omit<TakePaymentDialogProps, 'query'> & { open: boolean; query: DeskPaymentsGetDueParams }

const Body = ({ open, query, overdueMinor = 0, onClose, onPaid }: BodyProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const pay = useTakePayment({ open, query })
  const { customer, saved } = pay
  const empty = pay.due.data !== undefined && pay.items.length === 0 && saved === null
  const finished = saved !== null || empty
  const name = customer?.anonymised ? t('takePayment.anonymised') : customer?.name
  const holding = useSkeletonHold(pay.due.isPending)
  // Opened from a booking none of whose money is due: what is listed belongs elsewhere.
  const elsewhere =
    query.bookingId !== undefined &&
    pay.items.length > 0 &&
    pay.items.every((item) => item.bookingId !== query.bookingId)
  const laterMinor = overdueMinor > 0 ? sumDue(pay.items) - overdueMinor : 0
  const content = () => {
    if (saved) return <TakePaymentSaved saved={saved} />
    if (holding)
      return (
        <LateSkeleton>
          <TakePaymentSkeleton />
        </LateSkeleton>
      )
    if (pay.due.isError) return <WarnNote>{t('takePayment.loadFailed')}</WarnNote>
    if (empty && pay.pass.covered.length > 0)
      return (
        <>
          <CoveredBookings pass={pay.pass} />
          <EmptyBlock dense>
            <CheckIcon />
            <Typography component="p">{t('takePayment.pass.allCovered')}</Typography>
          </EmptyBlock>
        </>
      )
    if (empty)
      return (
        <EmptyBlock dense>
          <CashIcon />
          <Typography component="p">{t('takePayment.empty')}</Typography>
        </EmptyBlock>
      )
    return <TakePaymentForm pay={pay} />
  }
  return (
    <AppDialog
      open={open}
      onClose={() => {
        if (saved) onPaid?.()
        onClose()
      }}
      title={t('takePayment.title')}
      titleNote={
        name && (
          <Typography variant="caption" component="span">
            {name}
          </Typography>
        )
      }
      onSubmit={(event) => {
        event.preventDefault()
        pay.submit()
      }}
      submitLabel={
        pay.takingMinor === null
          ? t('takePayment.submitPlain')
          : t('takePayment.submit', { amount: money(pay.takingMinor) })
      }
      doneLabel={t('takePayment.done')}
      done={saved !== null}
      submitting={pay.saving}
      submitDisabled={!pay.canSubmit}
      noSubmit={empty || pay.due.isError}
      closeDisabled={pay.saving}
      cancelLabel={finished ? t('common.action.close') : undefined}
      width={mockupTokens.receptionCalendar.dialogWidth}
      sheetOnPhone
    >
      {pay.pass.refused && saved === null && <WarnNote>{t('takePayment.pass.refused')}</WarnNote>}
      {pay.refusal === 'nothing_due' && saved === null && <WarnNote>{t('takePayment.nothingDue')}</WarnNote>}
      {pay.refusal === 'company_incomplete' && <WarnNote>{t('takePayment.companyIncomplete')}</WarnNote>}
      {pay.creditShortMinor !== null && saved === null && (
        <WarnNote>{t('errors.CREDIT_INSUFFICIENT', { amount: money(pay.creditShortMinor) })}</WarnNote>
      )}
      {elsewhere && saved === null && (
        <Typography variant="caption" component="p">
          {laterMinor > 0
            ? t('takePayment.elsewhereLater', { overdue: money(overdueMinor), later: money(laterMinor) })
            : t('takePayment.elsewhere')}
        </Typography>
      )}
      {content()}
    </AppDialog>
  )
}

// G-P3, from the panel, a new booking, the check-in row, the customer's card and "Nezaplaceno". Each open is one
// recording: a fresh draft and one `clientRequestId`, so a double tap answers with the first answer.
export const TakePaymentDialog = ({ query, overdueMinor, onClose, onPaid }: TakePaymentDialogProps) => {
  const open = query !== null
  const shown = useLastNonNull(query)
  const opens = useOpenKey(open)
  if (shown === null) return null
  return <Body key={opens} open={open} query={shown} overdueMinor={overdueMinor} onClose={onClose} onPaid={onPaid} />
}
