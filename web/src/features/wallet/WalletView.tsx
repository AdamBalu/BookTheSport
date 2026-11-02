import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { useWalletGetWallet } from 'src/api/endpoints/credit/credit'
import { mockupTokens, tokens } from 'src/app/tokens'
import { useCentre, useCentreModules } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { BalanceCaption, BalanceCard, BalanceSkeleton } from 'src/components/credit/BalanceCard.styles'
import { ErrorView } from 'src/components/ErrorView'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { PageStack } from 'src/components/PageStack'
import { usePassesTab } from 'src/components/wallet-tabs/usePassesTab'
import { WalletHeader } from 'src/components/wallet-tabs/WalletHeader'
import { formatLocalDate } from 'src/utils/localTime'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { DebtButtons, DebtNotice } from './DebtBlock'
import { TopUpBlock } from './TopUpBlock'
import { useDebtBookings } from './wallet.queries'
import { EntriesSkeleton, WalletEntries } from './WalletEntries'
import {
  Columns,
  DockAction,
  DockAmount,
  DockBalance,
  DockNote,
  FirstColumn,
  Group,
  PageNote,
  ReadOnlyChips,
  TopUpCard,
  TopUpDock,
} from './WalletView.styles'

import type { ReactNode } from 'react'
import type { WalletDto } from 'src/api/model'

const CHIP_SKELETONS = 4
const RULE_LINES = ['100%', '96%', '92%', '60%']

const BalanceBlock = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation()
  const { name } = useCentre()
  return (
    <BalanceCard>
      <BalanceCaption>{t('wallet.balanceAt', { centre: name })}</BalanceCaption>
      {children}
    </BalanceCard>
  )
}

// One caption, no card (D-K1): each sentence follows its setting, so none promises what the centre doesn't do.
const RulesCaption = ({ wallet }: { wallet: WalletDto }) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { expiryMonths: count, expiresOn, payoutAllowed, depositMinor } = wallet
  const sentences = [
    ...(count === null
      ? []
      : [
          expiresOn === null
            ? t('wallet.caption.expiryRule', { count })
            : t('wallet.caption.expiry', { count, date: formatLocalDate(expiresOn, i18n.language, true) }),
        ]),
    t(payoutAllowed ? 'wallet.caption.payoutOn' : 'wallet.caption.payoutOff'),
    ...(depositMinor === null ? [] : [t('wallet.caption.deposit', { amount: money(depositMinor) })]),
  ]
  return (
    <Typography variant="caption" component="p" className="tnum">
      {sentences.join(' ')}
    </Typography>
  )
}

const WalletContent = ({ wallet }: { wallet: WalletDto }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const indebted = wallet.debtMinor > 0
  const heldMinor = wallet.balanceMinor - wallet.availableMinor
  const { credit, reservations } = useCentreModules()
  const debts = useDebtBookings(indebted && reservations)
  if (!credit)
    return (
      <Columns>
        <FirstColumn>
          {indebted && <DebtNotice wallet={wallet} debts={debts} />}
          <DebtButtons wallet={wallet} />
        </FirstColumn>
      </Columns>
    )
  return (
    <Columns>
      <FirstColumn>
        {indebted && <DebtNotice wallet={wallet} debts={debts} />}
        <BalanceBlock>
          <Typography variant="figure">
            <NumberGlide value={wallet.balanceMinor} format={money} step={MINOR_PER_MAJOR} />
          </Typography>
          {heldMinor > 0 && (
            <Typography variant="caption" component="p" className="tnum">
              {t('checkout.credit.resume', { price: money(heldMinor) })}
            </Typography>
          )}
        </BalanceBlock>
        {indebted ? (
          <DebtButtons wallet={wallet} />
        ) : (
          <>
            <TopUpBlock wallet={wallet} />
            <RulesCaption wallet={wallet} />
          </>
        )}
      </FirstColumn>
      <WalletEntries debts={debts} />
    </Columns>
  )
}

// G-KC1 loading: shaped like the page.
const WalletSkeleton = () => {
  const { t } = useTranslation()
  const { figure } = tokens.type
  const { credit } = useCentreModules()
  if (!credit)
    return (
      <Columns role="status" aria-label={t('wallet.loading')}>
        <FirstColumn aria-hidden>
          <Skeleton variant="rounded" height={mockupTokens.space.listItemHeight} />
          <Skeleton variant="rounded" height={tokens.space.buttonHeight} />
        </FirstColumn>
      </Columns>
    )
  return (
    <Columns>
      <FirstColumn>
        <BalanceBlock>
          <BalanceSkeleton variant="text" width="40%" height={figure.size * figure.lineHeight} />
        </BalanceBlock>
        <TopUpCard>
          <Group aria-hidden>
            <Typography variant="groupLabel" component="p">
              {t('wallet.topUp.title')}
            </Typography>
            <ReadOnlyChips>
              {Array.from({ length: CHIP_SKELETONS }, (_, index) => (
                <Skeleton
                  key={index}
                  variant="rounded"
                  width={tokens.space.minTarget * 2}
                  height={tokens.space.minTarget}
                />
              ))}
            </ReadOnlyChips>
            <Skeleton variant="rounded" height={mockupTokens.wallet.skeletonAmountField} />
            <PageNote>
              <Skeleton variant="text" width="70%" />
            </PageNote>
          </Group>
          <TopUpDock aria-hidden>
            <DockAmount>
              <Skeleton variant="text" width="30%" />
            </DockAmount>
            <DockBalance>
              <Skeleton variant="text" width={mockupTokens.wallet.skeletonDockBalance} />
            </DockBalance>
            <DockAction>
              <Skeleton
                variant="rounded"
                width={mockupTokens.wallet.skeletonDockAction}
                height={tokens.space.buttonHeight}
              />
            </DockAction>
            <DockNote>
              <Skeleton variant="text" />
            </DockNote>
          </TopUpDock>
        </TopUpCard>
        <Typography variant="caption" component="div" aria-hidden>
          {RULE_LINES.map((width) => (
            <Skeleton key={width} variant="text" width={width} />
          ))}
        </Typography>
      </FirstColumn>
      <Group>
        <Typography variant="groupLabel" component="p">
          {t('wallet.entries')}
        </Typography>
        <EntriesSkeleton />
      </Group>
    </Columns>
  )
}

// screen-account-wallet (G-KC1, G-KC4): the balance at this centre, "Dobít" or the debt, and the account's rows. Every
// figure is the server's; only the dock's "nový zůstatek" is added up here, for display. With Kredit off (§9.3) only a
// debt brings someone here, so it is the debt and its buttons: no balance, no rows, nothing of the module asked.
export const WalletView = () => {
  const { t } = useTranslation()
  const wallet = useWalletGetWallet()
  const { known } = usePassesTab()
  return (
    <PageStack>
      <WalletHeader title={t('wallet.title')} />
      {wallet.isError ? (
        <ErrorView inline title={t('wallet.loadError')} />
      ) : (
        <LoadSwap loading={wallet.isPending || !known} skeleton={<WalletSkeleton />}>
          {wallet.data && <WalletContent wallet={wallet.data} />}
        </LoadSwap>
      )}
    </PageStack>
  )
}
