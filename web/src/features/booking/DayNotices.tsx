import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router'
import { Typography } from '@mui/material'

import { useWalletGetWallet } from 'src/api/endpoints/credit/credit'
import { WALLET_ROUTE } from 'src/app/routes'
import { usePaymentsTestMode } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { debtDrawMinor } from 'src/components/credit/debtDraw'
import { usePayDebtsFromCredit } from 'src/components/credit/usePayDebtsFromCredit'
import { AlertIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { PaperButton } from 'src/components/PaperButton'
import { usePayOnline } from 'src/components/payment/usePayOnline'
import { StateView } from 'src/components/StateView'
import { weekdayIndex } from 'src/utils/bookingFormat'
import { rememberBookingReturn } from 'src/utils/bookingReturn'
import { formatLocalDate } from 'src/utils/localTime'

import { PanelCard } from './BookingView.styles'
import { NoticeAction, NoticeActionText, NoticeCard } from './DayStates.styles'

import type { BookingBlockDto, WalletDto } from 'src/api/model'

// G-P6, G-KC3: the debt with its ways out, where the centre takes money online or there is credit. Nothing is drawn
// without this tap; what credit doesn't cover stays owed (§2.6).
const DebtPayNotice = ({ owedMinor, wallet }: { owedMinor: number; wallet: WalletDto }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const testMode = usePaymentsTestMode()
  const { paying, payDebts } = usePayOnline()
  const { spending, payFromCredit } = usePayDebtsFromCredit()
  const draw = debtDrawMinor(wallet)
  const OnlineButton = draw > 0 ? PaperButton : Button
  return (
    <NoticeAction tone="caution" role="status">
      <AlertIcon />
      <NoticeActionText>{t('booking.blocked.debtOnline', { amount: money(owedMinor) })}</NoticeActionText>
      {draw > 0 && (
        <Button
          size="small"
          loading={spending}
          disabled={paying}
          onClick={() => {
            payFromCredit(draw)
          }}
        >
          {t('wallet.debt.fromCredit', { amount: money(draw) })}
        </Button>
      )}
      {wallet.topUp.online && (
        <OnlineButton size="small" loading={paying} disabled={spending} onClick={payDebts}>
          {t(testMode ? 'payOnline.simulatePlain' : 'payOnline.action')}
        </OnlineButton>
      )}
    </NoticeAction>
  )
}

// §2.5, G-KC3: the limit says what it takes to book online again, and where to do it.
const LimitTopUpNotice = ({ strikes, depositMinor }: { strikes: number; depositMinor: number }) => {
  const { t } = useTranslation()
  const money = useMoney()
  return (
    <NoticeAction tone="caution" role="status">
      <AlertIcon />
      <NoticeActionText>
        {t('booking.blocked.limit', { count: strikes })} {t('wallet.caption.deposit', { amount: money(depositMinor) })}
      </NoticeActionText>
      <Button component={Link} to={WALLET_ROUTE} size="small">
        {t('booking.blocked.topUp')}
      </Button>
    </NoticeAction>
  )
}

// Plan §1: the centre asks for credit before booking online. It says how much is missing and, where top-ups run online,
// leads to the wallet; the return page then leads back to this very view. Otherwise the reception tops up.
const TopUpNotice = ({ blocked, wallet }: { blocked: BookingBlockDto; wallet: WalletDto | undefined }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const location = useLocation()
  const amounts = { required: money(blocked.requiredMinor ?? 0), missing: money(blocked.missingMinor ?? 0) }
  const text = t(
    blocked.topUpMode === 'every_booking' ? 'booking.blocked.topUpEvery' : 'booking.blocked.topUpFirst',
    amounts,
  )
  const topUpOn = wallet !== undefined && (wallet.topUp.presetsMinor.length > 0 || wallet.topUp.custom !== null)
  if (topUpOn && wallet.topUp.online)
    return (
      <NoticeAction tone="caution" role="status">
        <AlertIcon />
        <NoticeActionText>{text}</NoticeActionText>
        <Button
          component={Link}
          to={WALLET_ROUTE}
          size="small"
          onClick={() => {
            rememberBookingReturn(`${location.pathname}${location.search}`)
          }}
        >
          {t('booking.blocked.topUp')}
        </Button>
      </NoticeAction>
    )
  return (
    <Notice tone="caution" role="status">
      <AlertIcon />
      <span>
        {wallet === undefined
          ? text
          : `${text} ${t(topUpOn ? 'booking.blocked.topUpAtDesk' : 'booking.blocked.bookAtDesk')}`}
      </span>
    </Notice>
  )
}

// G12 above the grid: why this customer cannot book online now (debt BKG-13, repeat late cancels BKG-7, the top-up rule).
export const BlockedCard = ({ blocked }: { blocked: BookingBlockDto }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const { reason, depositMinor } = blocked
  const { data: wallet } = useWalletGetWallet({
    query: { enabled: reason === 'debt' || reason === 'limit' || reason === 'top_up', retry: false },
  })
  if (reason === 'top_up') return <TopUpNotice blocked={blocked} wallet={wallet} />
  if (wallet && reason === 'debt' && (wallet.topUp.online || debtDrawMinor(wallet) > 0))
    return <DebtPayNotice owedMinor={blocked.owedMinor ?? 0} wallet={wallet} />
  const topUpOn = wallet !== undefined && (wallet.topUp.presetsMinor.length > 0 || wallet.topUp.custom !== null)
  if (reason === 'limit' && depositMinor !== null && topUpOn && wallet.topUp.online)
    return <LimitTopUpNotice strikes={blocked.strikes ?? 0} depositMinor={depositMinor} />
  return (
    <Notice tone="caution" role="status">
      <AlertIcon />
      <span>
        {blocked.reason === 'debt'
          ? t('booking.blocked.debt', { amount: money(blocked.owedMinor ?? 0) })
          : blocked.reason === 'limit'
            ? t('booking.blocked.limit', { count: blocked.strikes ?? 0 })
            : t('booking.blocked.other')}
      </span>
    </Notice>
  )
}

// G4: a closed day, calm, in both modes.
export const ClosedCard = ({ date }: { date: string }) => {
  const { t, i18n } = useTranslation()
  return (
    <NoticeCard component="section">
      <Typography variant="h2">
        {t(`booking.closed.title.${String(weekdayIndex(date))}`, { date: formatLocalDate(date, i18n.language) })}
      </Typography>
      <Typography variant="caption" component="p">
        {t('booking.closed.body')}
      </Typography>
    </NoticeCard>
  )
}

// G9: the day did not load; "Načíst znovu" asks again.
export const DayErrorCard = ({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) => {
  const { t } = useTranslation()
  return (
    <PanelCard>
      <StateView
        inline
        tone="warning"
        icon={<AlertIcon />}
        title={t('booking.dayError')}
        message={t('common.error.retryLater')}
        action={
          <Button loading={retrying} onClick={onRetry}>
            {t('common.action.reload')}
          </Button>
        }
      />
    </PanelCard>
  )
}
