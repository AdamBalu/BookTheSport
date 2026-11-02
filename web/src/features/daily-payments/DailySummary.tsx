import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentreModules } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Avatar } from 'src/components/Avatar'
import { MoneyLine, Rule } from 'src/components/booking-fees/FeeDialogParts.styles'
import { ArrowRightIcon, CardIcon, CashIcon, GiftIcon, WalletIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { StackCard } from 'src/components/StackCard'
import { initials } from 'src/utils/initials'

import { Block, CardAmount, ColumnStack, ItemLines, Lines, SumRow } from './DailyPayments.styles'

import type { DailyMethod, DailyPaymentsDto } from 'src/api/model'

// The rows of "Podle způsobu platby": a voucher and a draw on credit only on a day that has one. A draw on credit is a row of its own
// name, no income, and only on a day that has one (G-KC8); the server keeps it out of the drawer and of "Podle personálu".
const METHOD_ROWS = [
  { method: 'cash', Icon: CashIcon },
  { method: 'card_terminal', Icon: CardIcon },
  { method: 'online', Icon: ArrowRightIcon },
  { method: 'voucher', Icon: GiftIcon },
  { method: 'credit', Icon: WalletIcon },
] as const satisfies readonly { method: DailyMethod; Icon: unknown }[]

// The plain lists of G-P5: no tiles, no opening float and no expected state (D3); every figure is the server's.
export const DailySummary = ({ day }: { day: DailyPaymentsDto }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const { onlinePayments } = useCentreModules()
  const counts = ({ count, refundCount, testCount = 0 }: { count: number; refundCount: number; testCount?: number }) =>
    [
      t('dailyPayments.count.payments', { count }),
      refundCount > 0 && t('dailyPayments.count.refunds', { count: refundCount }),
      testCount > 0 && t('dailyPayments.count.tests', { count: testCount }),
    ]
      .filter(Boolean)
      .join(' · ')
  return (
    <ColumnStack>
      <Block>
        <Typography variant="subtitle1" component="h2">
          {t('dailyPayments.byMethod')}
        </Typography>
        <ListSurface>
          {METHOD_ROWS.map(({ method, Icon }) => {
            const sum = day.byMethod.find((row) => row.method === method)
            if (!sum) return null
            const credit = method === 'credit'
            const optional = credit || method === 'voucher' || (method === 'online' && !onlinePayments)
            if (optional && sum.count + sum.refundCount === 0) return null
            return (
              <SumRow key={method}>
                <Icon />
                <ItemLines>
                  <Typography variant="subtitle1" component="span">
                    {t(credit ? 'dailyPayments.fromCredit.label' : `dailyPayments.method.${method}`)}
                  </Typography>
                  <Typography variant="caption" component="span">
                    {credit ? `${counts(sum)} · ${t('dailyPayments.fromCredit.notIncome')}` : counts(sum)}
                  </Typography>
                </ItemLines>
                <CardAmount variant="subtitle1" component="span">
                  {money(sum.sumMinor)}
                </CardAmount>
              </SumRow>
            )
          })}
        </ListSurface>
      </Block>
      {day.byStaff.length > 0 && (
        <Block>
          <Typography variant="subtitle1" component="h2">
            {t('dailyPayments.byStaff')}
          </Typography>
          <ListSurface>
            {day.byStaff.map((sum) => (
              <SumRow key={sum.staffMemberId}>
                <Avatar aria-hidden>{initials(sum.name)}</Avatar>
                <ItemLines>
                  <Typography variant="subtitle1" component="span">
                    {sum.name ?? t('dailyPayments.noStaff')}
                  </Typography>
                  <Typography variant="caption" component="span">
                    {counts(sum)}
                  </Typography>
                </ItemLines>
                <CardAmount variant="subtitle1" component="span">
                  {money(sum.sumMinor)}
                </CardAmount>
              </SumRow>
            ))}
          </ListSurface>
        </Block>
      )}
      <Block>
        <Typography variant="subtitle1" component="h2">
          {t('dailyPayments.drawer.title')}
        </Typography>
        <StackCard>
          <Lines>
            <MoneyLine>
              <span className="muted">{t('dailyPayments.drawer.in')}</span>
              <span className="tnum">{money(day.drawer.cashInMinor)}</span>
            </MoneyLine>
            <MoneyLine>
              <span className="muted">{t('dailyPayments.drawer.out')}</span>
              <span className="tnum">{money(day.drawer.cashOutMinor)}</span>
            </MoneyLine>
            <Rule />
            <MoneyLine>
              <Typography variant="subtitle1" component="span">
                {t('dailyPayments.drawer.net')}
              </Typography>
              <Typography variant="subtitle1" component="span" className="tnum">
                {money(day.drawer.cashNetMinor)}
              </Typography>
            </MoneyLine>
          </Lines>
        </StackCard>
      </Block>
    </ColumnStack>
  )
}
