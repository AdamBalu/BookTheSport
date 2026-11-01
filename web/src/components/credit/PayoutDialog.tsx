import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'
import { useQuery } from '@tanstack/react-query'

import { useDeskCreditPayout } from 'src/api/endpoints/credit/credit'
import { deskPaymentsPreview } from 'src/api/endpoints/payments/payments'
import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { MoneyLine } from 'src/components/booking-fees/FeeDialogParts.styles'
import { CaptionError } from 'src/components/CaptionError'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { useOpenKey } from 'src/components/useOpenKey'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'

import { TenderChoice } from './TenderChoice'
import { useCreditRefresh } from './useCreditRefresh'

import type { DeskTopUpTender } from 'src/api/model'

type PayoutDialogProps = {
  open: boolean
  customerId: string
  customerName: string
  availableMinor: number
  onClose: () => void
}

// The drawer's rounded sum, from the api's one rounding (XC-8). The preview only rounds what it is handed and looks no
// item up, so the request id stands in for a due part: nothing is read or written.
const useCashFigure = (clientRequestId: string, availableMinor: number) =>
  useQuery({
    queryKey: ['/reception/payments/preview', 'payout', availableMinor],
    enabled: availableMinor > 0,
    queryFn: ({ signal }) =>
      deskPaymentsPreview(
        {
          items: [{ duePartId: clientRequestId, bookingId: null, amountMinor: availableMinor }],
          tenders: [{ tender: 'cash', amountMinor: availableMinor }],
        },
        signal,
      ),
    select: (preview) => preview.tenders[0],
  })

const Body = ({ open, customerId, customerName, availableMinor, onClose }: PayoutDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const money = useMoney()
  const refresh = useCreditRefresh(customerId)
  const beat = useConfirmBeat()
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [tender, setTender] = useState<DeskTopUpTender>('cash')
  const [expectedMinor, setExpectedMinor] = useState(availableMinor)
  const [refusal, setRefusal] = useState<'changed' | 'off' | 'test_money' | null>(null)
  const inFlight = useRef(false)
  const payout = useDeskCreditPayout()
  const cash = useCashFigure(clientRequestId, expectedMinor)
  const cashTender = tender === 'cash'
  // Null while the drawer's sum is not known yet: nothing to confirm.
  const payingMinor = cashTender ? (cash.data?.amountMinor ?? null) : expectedMinor
  const roundingMinor = cashTender ? (cash.data?.roundingMinor ?? 0) : 0
  const refused = refusal === 'off' || refusal === 'test_money'
  const nothing = expectedMinor <= 0 || refused
  const submit = () => {
    if (payingMinor === null || nothing || inFlight.current || beat.done) return
    inFlight.current = true
    payout.mutate(
      { customerId, data: { clientRequestId, expectedMinor, tender } },
      {
        onSuccess: () => {
          refresh()
          beat.play(onClose)
        },
        onError: (error) => {
          refresh()
          const code = apiErrorCode(error)
          const now = Number(apiErrorDetails(error)[0])
          if (code === 'CREDIT_CHANGED' && Number.isInteger(now)) {
            setExpectedMinor(now)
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
      submitLabel={
        payingMinor === null
          ? t('creditDesk.payout.submitPlain')
          : t('creditDesk.payout.submit', { amount: money(payingMinor) })
      }
      doneLabel={t('creditDesk.payout.done')}
      done={beat.done}
      submitting={payout.isPending}
      submitDisabled={payingMinor === null}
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
            <span className="tnum">{money(expectedMinor)}</span>
          </MoneyLine>
          {expectedMinor > 0 && (
            <>
              <TenderChoice tender={tender} onChange={setTender} />
              <MoneyLine>
                <Typography variant="subtitle1" component="span">
                  {t('creditDesk.payout.paying')}
                </Typography>
                <Typography variant="figure" className="tnum">
                  {payingMinor === null ? '' : money(payingMinor)}
                </Typography>
              </MoneyLine>
              {cashTender && roundingMinor !== 0 && (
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
              {cashTender && cash.isError && <CaptionError>{t('takePayment.previewFailed')}</CaptionError>}
            </>
          )}
        </>
      )}
    </AppDialog>
  )
}

// G-KC6: all that is available, never part of it, so there is no amount to type. One recording per open.
export const PayoutDialog = (props: PayoutDialogProps) => <Body key={useOpenKey(props.open)} {...props} />
