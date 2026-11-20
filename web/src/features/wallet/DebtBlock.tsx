import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentreModules, usePaymentsTestMode } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { debtDrawMinor } from 'src/components/credit/debtDraw'
import { usePayDebtsFromCredit } from 'src/components/credit/usePayDebtsFromCredit'
import { AlertIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { PaperButton } from 'src/components/PaperButton'
import { usePayOnline } from 'src/components/payment/usePayOnline'
import { formatBookingDay } from 'src/utils/bookingFormat'

import { debtName } from './wallet.format'
import { CentredCaption, DebtActions, Group } from './WalletView.styles'

import type { MyBookingSummaryDto, WalletDto } from 'src/api/model'

type DebtProps = { wallet: WalletDto; debts: MyBookingSummaryDto[] }

// G-KC1: what is owed comes first, with what each debt was, as far as the customer's bookings say.
export const DebtNotice = ({ wallet, debts }: DebtProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { credit } = useCentreModules()
  const payable = wallet.topUp.online || (credit && wallet.availableMinor > 0)
  return (
    <Notice tone="caution" role="status">
      <AlertIcon />
      <Group tight>
        <Typography variant="subtitle1" component="p">
          {t(payable ? 'booking.blocked.debtOnline' : 'booking.blocked.debt', { amount: money(wallet.debtMinor) })}
        </Typography>
        {debts.map((debt) => (
          <Typography key={debt.id} variant="caption" component="p">
            {t('wallet.debt.detail', {
              activity: debt.activity.name,
              day: formatBookingDay(debt.date, i18n.language),
              name: debtName(debt, t).toLocaleLowerCase(i18n.language),
              amount: money(debt.owedMinor),
            })}
          </Typography>
        ))}
      </Group>
    </Notice>
  )
}

// G-KC1, D-K8: "Zaplatit z kreditu" is the one filled button whenever there is credit, for what it can cover; §2.6's
// rest stays owed. Without credit, or with Kredit off whatever the balance, the online payment takes its place. Nothing
// is ever drawn without this tap.
export const DebtButtons = ({ wallet }: { wallet: WalletDto }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const { spending, payFromCredit } = usePayDebtsFromCredit()
  const { paying, payDebts } = usePayOnline()
  const { debtMinor, topUp } = wallet
  const { credit } = useCentreModules()
  const testMode = usePaymentsTestMode()
  const draw = credit ? debtDrawMinor(wallet) : 0
  const rest = debtMinor - draw
  if (draw === 0 && !topUp.online) return null
  return (
    <DebtActions>
      {draw > 0 && (
        <Button
          fullWidth
          loading={spending}
          disabled={paying}
          onClick={() => {
            payFromCredit(draw)
          }}
        >
          {t('wallet.debt.fromCredit', { amount: money(draw) })}
        </Button>
      )}
      {topUp.online &&
        (draw > 0 ? (
          <PaperButton fullWidth loading={paying} disabled={spending} onClick={payDebts}>
            {t(testMode ? 'payOnline.simulate' : 'payOnline.actionAmount', { price: money(debtMinor) })}
          </PaperButton>
        ) : (
          <Button fullWidth loading={paying} onClick={payDebts}>
            {testMode
              ? t('payOnline.simulate', { price: money(debtMinor) })
              : t('wallet.debt.pay', { amount: money(debtMinor) })}
          </Button>
        ))}
      <CentredCaption>
        {draw > 0 && rest > 0 && `${t('wallet.debt.rest', { amount: money(rest) })} `}
        {t('wallet.debt.atDesk')}
      </CentredCaption>
    </DebtActions>
  )
}
