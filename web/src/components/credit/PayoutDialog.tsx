import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useDeskCreditPayout } from 'src/api/endpoints/credit/credit'
import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { MoneyLine } from 'src/components/booking-fees/FeeDialogParts.styles'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { useOpenKey } from 'src/components/useOpenKey'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { TenderChoice } from './TenderChoice'
import { useCreditRefresh } from './useCreditRefresh'

import type { DeskTopUpTender } from 'src/api/model'

type PayoutDialogProps = {
  open: boolean
  customerId: string
  customerName: string
  availableMinor: number
  payoutCashMinor: number
  onClose: () => void
}

const Body = ({ open, customerId, customerName, availableMinor, payoutCashMinor, onClose }: PayoutDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const money = useMoney()
  const refresh = useCreditRefresh(customerId)
  const beat = useConfirmBeat()
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [tender, setTender] = useState<DeskTopUpTender>(payoutCashMinor > 0 ? 'cash' : 'card_terminal')
  const [refusal, setRefusal] = useState<'changed' | 'off' | 'test_money' | null>(null)
  const inFlight = useRef(false)
  const payout = useDeskCreditPayout()
  const cashTender = tender === 'cash'
  const payingMinor = cashTender ? payoutCashMinor : availableMinor
  const roundingMinor = payingMinor - availableMinor
  const refused = refusal === 'off' || refusal === 'test_money'
  // Below half a crown a drawer has nothing to hand over: only the terminal can pay it.
  const cashNothing = cashTender && payoutCashMinor === 0
  const nothing = availableMinor <= 0 || refused || cashNothing
  const submit = () => {
    if (nothing || inFlight.current || beat.done) return
    inFlight.current = true
    payout.mutate(
      { customerId, data: { clientRequestId, expectedMinor: availableMinor, tender } },
      {
        // The refresh waits for the beat: its figure would take the dialog's own away from under the done label.
        onSuccess: () => {
          beat.play(() => {
            refresh()
            onClose()
          })
        },
        onError: (error) => {
          refresh()
          const code = apiErrorCode(error)
          if (code === 'CREDIT_CHANGED') {
            setRefusal('changed')
          } else if (code === 'CREDIT_PAYOUT_OFF') {
            setRefusal('off')
          } else if (code === 'CREDIT_TEST_MONEY') {
            setRefusal('test_money')
          } else {
            enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
          }
        },
        onSettled: () => {
          inFlight.current = false
        },
      },
    )
  }
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('creditDesk.payout.title')}
      titleNote={
        <Typography variant="caption" component="span">
          {customerName}
        </Typography>
      }
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
      submitLabel={t('creditDesk.payout.submit', { amount: money(payingMinor) })}
      doneLabel={t('creditDesk.payout.done')}
      done={beat.done}
      submitting={payout.isPending}
      noSubmit={nothing}
      closeDisabled={payout.isPending}
      cancelLabel={nothing ? t('common.action.close') : undefined}
      width={mockupTokens.receptionCalendar.dialogWidth}
      sheetOnPhone
    >
      {refusal === 'changed' && <WarnNote>{t('errors.CREDIT_CHANGED')}</WarnNote>}
      {refusal === 'off' && <WarnNote>{t('errors.CREDIT_PAYOUT_OFF')}</WarnNote>}
      {refusal === 'test_money' && <WarnNote>{t('errors.CREDIT_TEST_MONEY')}</WarnNote>}
      {!refused && (
        <>
          <MoneyLine>
            <span className="muted">{t('creditDesk.payout.balance')}</span>
            <span className="tnum">{money(availableMinor)}</span>
          </MoneyLine>
          {availableMinor > 0 && (
            <>
              <TenderChoice tender={tender} onChange={setTender} />
              {cashNothing ? (
                <WarnNote>{t('creditDesk.payout.cashNothing')}</WarnNote>
              ) : (
                <MoneyLine>
                  <Typography variant="subtitle1" component="span">
                    {t('creditDesk.payout.paying')}
                  </Typography>
                  <Typography variant="figure" className="tnum">
                    {money(payingMinor)}
                  </Typography>
                </MoneyLine>
              )}
              {roundingMinor !== 0 && !cashNothing && (
                <Typography variant="caption" component="p" className="tnum">
                  {t('takePayment.rounded', {
                    amount: `${roundingMinor < 0 ? '−' : '+'}${money(Math.abs(roundingMinor))}`,
                  })}
                </Typography>
              )}
              {!cashTender && (
                <Typography variant="caption" component="p">
                  {t('creditDesk.payout.terminalCaption')}
                </Typography>
              )}
            </>
          )}
        </>
      )}
    </AppDialog>
  )
}

// G-KC6: all that is available, never part of it, so there is no amount to type. One recording per open.
export const PayoutDialog = (props: PayoutDialogProps) => <Body key={useOpenKey(props.open)} {...props} />
