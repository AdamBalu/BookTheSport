import { useTranslation } from 'react-i18next'

import { useWalletGetEntries, useWalletGetWallet } from 'src/api/endpoints/credit/credit'
import { mockupTokens, tokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { BalanceCaption, BalanceSkeleton } from 'src/components/credit/BalanceCard.styles'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { SuccessMark } from 'src/components/success-moment/SuccessMark'
import { useSuccessMoment } from 'src/components/success-moment/useSuccessMoment'
import { HiddenText } from 'src/components/visuallyHidden'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { TopUpDoneActions } from './BackToWallet'
import { ReturnLayout } from './ReturnLayout'
import { ActionEnter, ChargedLine, HeroCard, HeroFigure, HeroPlus } from './TopUpDone.styles'

import type { CreditEntryDto, MyPaymentDto } from 'src/api/model'

const NEWEST_ONLY = { pageSize: 1 }
const { moment } = mockupTokens.wallet

// This payment's own row: a gateway top-up posts in the transaction that marks it paid, with the same time.
const isOwnEntry = (entry: CreditEntryDto | undefined, { amountMinor, paidAt }: MyPaymentDto) =>
  entry?.kind === 'top_up' &&
  entry.amountMinor === amountMinor &&
  paidAt !== null &&
  Date.parse(entry.at) === Date.parse(paidAt)

// "Kredit je dobitý" (G-KC2). The figure is the server's, read after arriving here. It counts up only where the balance
// before is a fact, this top-up being the account's newest row; with anything newer it is simply the figure. The
// document is in "Moje platby" and in the mail. Nothing here waits for the moment: the button works from the first frame.
export const TopUpDone = ({ payment }: { payment: MyPaymentDto }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const play = useSuccessMoment(payment.id, payment.paidAt)
  const wallet = useWalletGetWallet({ query: { refetchOnMount: 'always' } })
  const entries = useWalletGetEntries(NEWEST_ONLY, { query: { refetchOnMount: 'always' } })
  const settled = wallet.isFetchedAfterMount && entries.isFetchedAfterMount
  const balance = settled ? wallet.data?.balanceMinor : undefined
  const newest = entries.data?.data[0]
  const own = isOwnEntry(newest, payment) ? newest : undefined
  const before = balance !== undefined && own ? balance - payment.amountMinor : null
  const count = play && before !== null && before >= 0
  const amount = money(payment.amountMinor)
  const status = () => {
    if (balance !== undefined) return t('paymentReturn.topUp.doneStatus', { balance: money(balance) })
    return settled ? t('paymentReturn.topUp.done') : ''
  }
  const figure = () => {
    if (balance === undefined) return null
    if (!count) return money(balance)
    return (
      <NumberGlide
        value={balance}
        from={before}
        format={money}
        step={MINOR_PER_MAJOR}
        delay={moment.count[0]}
        duration={moment.count[1]}
      />
    )
  }
  return (
    <ReturnLayout
      tone="accent"
      mark={<SuccessMark play={play} testId="top-up-mark" />}
      title={t('paymentReturn.topUp.done')}
      actions={
        <ActionEnter play={play}>
          <TopUpDoneActions />
        </ActionEnter>
      }
    >
      <HiddenText role="status">{status()}</HiddenText>
      {(!settled || balance !== undefined) && (
        <HeroCard play={play} aria-hidden>
          <BalanceCaption>{t('paymentReturn.topUp.newBalance')}</BalanceCaption>
          <HeroFigure play={count}>
            {figure() ?? (
              <BalanceSkeleton
                variant="text"
                width="60%"
                height={tokens.type.figure.size * tokens.type.figure.lineHeight}
              />
            )}
          </HeroFigure>
          <HeroPlus play={play}>{`+${amount}`}</HeroPlus>
        </HeroCard>
      )}
      {settled && (
        <ChargedLine play={play}>
          {t('paymentReturn.topUp.charged', { amount, method: t(`wallet.method.${own?.method ?? 'gateway'}`) })}
        </ChargedLine>
      )}
    </ReturnLayout>
  )
}
