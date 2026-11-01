import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useDeskCreditTopUp } from 'src/api/endpoints/credit/credit'
import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { MoneyLine, Tight } from 'src/components/booking-fees/FeeDialogParts.styles'
import { ReceiptLine } from 'src/components/payment/ReceiptLine'
import { Section } from 'src/components/payment/TakePayment.styles'
import { useOpenKey } from 'src/components/useOpenKey'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { TenderChoice } from './TenderChoice'
import { initialTopUpChoice, topUpAmount } from './topUpChoice'
import { TopUpFields } from './TopUpFields'
import { useCreditRefresh } from './useCreditRefresh'

import type { CustomerCreditDto, DeskTopUpDto, DeskTopUpTender } from 'src/api/model'

type TopUpDialogProps = {
  open: boolean
  customerId: string
  customerName: string
  credit: CustomerCreditDto
  onClose: () => void
}

const Saved = ({ saved, tender }: { saved: DeskTopUpDto; tender: DeskTopUpTender }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const receipt = saved.payment.documents.find((document) => document.kind === 'receipt')
  return (
    <>
      <Tight>
        <MoneyLine>
          <Typography variant="subtitle1" component="span">
            {t(`creditDesk.topUp.saved.${tender}`)}
          </Typography>
          <Typography variant="subtitle1" component="span" className="tnum">
            {money(saved.payment.amountMinor)}
          </Typography>
        </MoneyLine>
        <MoneyLine>
          <span className="muted">{t('creditDesk.topUp.newBalance')}</span>
          <span className="tnum">{money(saved.balanceMinor)}</span>
        </MoneyLine>
      </Tight>
      {receipt && <ReceiptLine paymentId={saved.payment.id} receipt={receipt} />}
    </>
  )
}

const Body = ({ open, customerId, customerName, credit, onClose }: TopUpDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const money = useMoney()
  const refresh = useCreditRefresh(customerId)
  const [choice, setChoice] = useState(() => initialTopUpChoice(credit.topUp))
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [tender, setTender] = useState<DeskTopUpTender>('cash')
  const [refusal, setRefusal] = useState<'off' | 'company_incomplete' | null>(null)
  const inFlight = useRef(false)
  const topUp = useDeskCreditTopUp()
  const saved = topUp.data ?? null
  const amountMinor = topUpAmount(choice, credit.topUp)
  const submit = () => {
    if (amountMinor === null || inFlight.current || saved || refusal) return
    inFlight.current = true
    topUp.mutate(
      { customerId, data: { clientRequestId, amountMinor, tender } },
      {
        onSuccess: refresh,
        onError: (error) => {
          const code = apiErrorCode(error)
          if (code === 'CREDIT_TOP_UP_OFF') {
            setRefusal('off')
            refresh()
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
  }
  const form = (
    <>
      {refusal === 'company_incomplete' && <WarnNote>{t('creditDesk.topUp.companyIncomplete')}</WarnNote>}
      <MoneyLine>
        <span className="muted">{t('creditDesk.topUp.balance')}</span>
        <span className="tnum">{money(credit.balanceMinor)}</span>
      </MoneyLine>
      <Section>
        <Typography variant="subtitle1">{t('creditDesk.topUp.amount')}</Typography>
        <TopUpFields
          label={t('creditDesk.topUp.amount')}
          options={credit.topUp}
          value={choice}
          onChange={setChoice}
          onSurface
        />
      </Section>
      <MoneyLine>
        <span className="muted">{t('creditDesk.topUp.newBalance')}</span>
        <Typography variant="subtitle1" component="span" className="tnum">
          {money(credit.balanceMinor + (amountMinor ?? 0))}
        </Typography>
      </MoneyLine>
      <TenderChoice tender={tender} onChange={setTender} />
    </>
  )
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('creditDesk.topUp.title')}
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
        amountMinor === null
          ? t('creditDesk.topUp.submitPlain')
          : t('creditDesk.topUp.submit', { amount: money(amountMinor) })
      }
      doneLabel={t('creditDesk.topUp.done')}
      done={saved !== null}
      submitting={topUp.isPending}
      submitDisabled={amountMinor === null || refusal !== null}
      noSubmit={refusal === 'off'}
      closeDisabled={topUp.isPending}
      cancelLabel={saved !== null || refusal === 'off' ? t('common.action.close') : undefined}
      width={mockupTokens.receptionCalendar.dialogWidth}
      sheetOnPhone
    >
      {saved && <Saved saved={saved} tender={tender} />}
      {!saved && refusal === 'off' && <WarnNote>{t('errors.CREDIT_TOP_UP_OFF')}</WarnNote>}
      {!saved && refusal !== 'off' && form}
    </AppDialog>
  )
}

// G-KC5, from the customer's card: one recording per open, so a double tap answers with the first answer.
export const TopUpDialog = (props: TopUpDialogProps) => <Body key={useOpenKey(props.open)} {...props} />
