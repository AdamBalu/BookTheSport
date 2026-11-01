import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography, useMediaQuery } from '@mui/material'
import { useTheme } from '@mui/material/styles'

import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { initialTopUpChoice, topUpAmount } from 'src/components/credit/topUpChoice'
import { TopUpFields } from 'src/components/credit/TopUpFields'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { TopUpResume } from './TopUpResume'
import { useWalletTopUp } from './useWalletTopUp'
import {
  DockAction,
  DockAmount,
  DockBalance,
  DockNote,
  Group,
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
// return page shows the server's figure. An amount the centre doesn't take leaves the button off.
const OnlineTopUp = ({ wallet }: { wallet: WalletDto }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const theme = useTheme()
  const desktop = useMediaQuery(theme.breakpoints.up('md'), { noSsr: true })
  const [choice, setChoice] = useState(() => initialTopUpChoice(wallet.topUp))
  const { wallet: device, livePaymentId, clearLivePayment, starting, start } = useWalletTopUp()
  const amount = topUpAmount(choice, wallet.topUp)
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
    if (device) return t(`wallet.topUp.via.${device}`)
    return amount === null ? t('wallet.topUp.title') : t('wallet.topUp.action', { amount: money(amount) })
  }
  return (
    <TopUpCard>
      <Group>
        <Heading>{t('wallet.topUp.title')}</Heading>
        <TopUpFields
          label={t('wallet.topUp.title')}
          options={wallet.topUp}
          value={choice}
          onChange={setChoice}
          onSurface={desktop}
        />
      </Group>
      <TopUpDock>
        {amount !== null && <DockAmount>{money(amount)}</DockAmount>}
        <DockBalance>
          {t('wallet.topUp.newBalance')}{' '}
          <NumberGlide value={wallet.balanceMinor + (amount ?? 0)} format={money} step={MINOR_PER_MAJOR} />
        </DockBalance>
        <DockAction>
          <Button
            disabled={amount === null}
            loading={starting}
            onClick={() => {
              if (amount !== null) start(amount)
            }}
          >
            {label()}
          </Button>
        </DockAction>
        <DockNote>{t('wallet.topUp.gatewayNote')}</DockNote>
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
