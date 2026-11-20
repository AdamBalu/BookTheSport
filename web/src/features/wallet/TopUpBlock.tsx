import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography, useMediaQuery } from '@mui/material'
import { useTheme } from '@mui/material/styles'

import { usePaymentsTestMode } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { initialTopUpChoice, topUpAmount } from 'src/components/credit/topUpChoice'
import { TopUpFields } from 'src/components/credit/TopUpFields'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { TopUpResume } from './TopUpResume'
import { useDockAway } from './useDockAway'
import { useWalletTopUp } from './useWalletTopUp'
import {
  DockAction,
  DockAmount,
  DockBalance,
  DockNote,
  Group,
  PageNote,
  ReadOnlyChip,
  ReadOnlyChips,
  TopUpCard,
  TopUpDock,
} from './WalletView.styles'

import type { WalletDto } from 'src/api/model'

const Heading = ({ children }: { children: string }) => (
  <Typography variant="groupLabel" component="h2">
    {children}
  </Typography>
)

// "Dobít" without a gateway (G-KC1): the amounts to read, and where the money is taken.
const AtTheDesk = ({ presetsMinor }: { presetsMinor: number[] }) => {
  const { t } = useTranslation()
  const money = useMoney()
  return (
    <TopUpCard>
      <Group>
        <Heading>{t('wallet.topUp.title')}</Heading>
        {presetsMinor.length > 0 && (
          <ReadOnlyChips>
            {presetsMinor.map((preset) => (
              <ReadOnlyChip key={preset}>{money(preset)}</ReadOnlyChip>
            ))}
          </ReadOnlyChips>
        )}
        <Typography variant="body1" component="p">
          {t('wallet.topUp.atDesk')}
        </Typography>
      </Group>
    </TopUpCard>
  )
}

// "Dobít" with a gateway (G-KC1): the amount, and the dock with what it makes. "Nový zůstatek" is display only: the
// return page shows the server's figure. An amount the centre doesn't take leaves the button off on the desktop; on the
// phone, where the field may be out of sight, the row is one action that goes to it. It stays one steady row while a
// typed 750 passes through 7 and 75, which hiding it whenever the field shows could not.
const OnlineTopUp = ({ wallet }: { wallet: WalletDto }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const theme = useTheme()
  const desktop = useMediaQuery(theme.breakpoints.up('md'), { noSsr: true })
  const testMode = usePaymentsTestMode()
  const [choice, setChoice] = useState(() => initialTopUpChoice(wallet.topUp))
  const { wallet: device, livePaymentId, clearLivePayment, starting, start } = useWalletTopUp()
  const amount = topUpAmount(choice, wallet.topUp)
  const amounts = useRef<HTMLElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const away = useDockAway(amounts, !desktop && livePaymentId === null)
  if (livePaymentId !== null)
    return (
      <TopUpCard>
        <Group>
          <Heading>{t('wallet.topUp.title')}</Heading>
          <TopUpResume paymentId={livePaymentId} onEnded={clearLivePayment} />
        </Group>
      </TopUpCard>
    )
  const label = () => {
    if (testMode)
      return amount === null ? t('payOnline.simulatePlain') : t('payOnline.simulate', { price: money(amount) })
    if (device) return t(`wallet.topUp.via.${device}`)
    return amount === null ? t('wallet.topUp.title') : t('wallet.topUp.action', { amount: money(amount) })
  }
  const phoneLabel = () => {
    if (testMode) return t('payOnline.simulatePlain')
    return device ? t(`wallet.method.${device}`) : t('wallet.topUp.title')
  }
  const note = testMode ? t('payOnline.simulateNote') : t('wallet.topUp.gatewayNotePage')
  const toField = () => {
    field.current?.scrollIntoView({ block: 'center' })
    field.current?.focus({ preventScroll: true })
  }
  return (
    <TopUpCard>
      <Group ref={amounts}>
        <Heading>{t('wallet.topUp.title')}</Heading>
        <TopUpFields
          label={t('wallet.topUp.title')}
          options={wallet.topUp}
          value={choice}
          onChange={setChoice}
          onSurface={desktop}
          inputRef={field}
        />
        {!desktop && <PageNote>{note}</PageNote>}
      </Group>
      <TopUpDock away={away}>
        {!desktop && amount === null ? (
          <DockAction alone>
            <Button onClick={toField}>{t('wallet.topUp.title')}</Button>
          </DockAction>
        ) : (
          <>
            {amount !== null && <DockAmount>{money(amount)}</DockAmount>}
            <DockBalance>
              {t('wallet.topUp.newBalance')}{' '}
              <NumberGlide value={wallet.balanceMinor + (amount ?? 0)} format={money} step={MINOR_PER_MAJOR} />
            </DockBalance>
            <DockAction>
              <Button
                aria-label={label()}
                disabled={amount === null}
                loading={starting}
                onClick={() => {
                  if (amount !== null) start(amount)
                }}
              >
                {desktop ? label() : phoneLabel()}
              </Button>
            </DockAction>
            {desktop && <DockNote>{testMode ? t('payOnline.simulateNote') : t('wallet.topUp.gatewayNote')}</DockNote>}
          </>
        )}
      </TopUpDock>
    </TopUpCard>
  )
}

// D-K8: not while there is a debt. Nothing at all where the centre offers no top-up.
export const TopUpBlock = ({ wallet }: { wallet: WalletDto }) => {
  const { presetsMinor, custom, online } = wallet.topUp
  if (presetsMinor.length === 0 && custom === null) return null
  return online ? <OnlineTopUp wallet={wallet} /> : <AtTheDesk presetsMinor={presetsMinor} />
}
