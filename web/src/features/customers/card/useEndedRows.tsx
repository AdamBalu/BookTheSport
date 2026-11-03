import { Typography } from '@mui/material'

import { GiftIcon, MembershipIcon, TicketIcon } from 'src/components/icons/icons'

import { HoldingItem, HoldingText } from './Holdings.styles'
import { useCardCopy } from './useCardCopy'

import type { ReactNode } from 'react'
import type { HoldingsDto } from 'src/api/model'

const row = (key: string, icon: ReactNode, name: string, caption: string) => (
  <HoldingItem key={key}>
    {icon}
    <HoldingText>
      <div>
        <Typography variant="subtitle1">{name}</Typography>
        <Typography variant="caption" component="p" className="tnum">
          {caption}
        </Typography>
      </div>
    </HoldingText>
  </HoldingItem>
)

// G-V9's "Skončené": what ended and how. The holdings carry no date for a void, so that one reads without it.
export const useEndedRows = () => {
  const { t, date, join } = useCardCopy()
  return ({ passes, memberships, vouchers }: HoldingsDto) => [
    ...passes
      .filter(({ state }) => state !== 'usable' && state !== 'upcoming')
      .map((pass) => {
        const remaining = pass.allowances.reduce((sum, allowance) => sum + allowance.remaining, 0)
        const granted = pass.allowances.reduce((sum, allowance) => sum + allowance.usesGranted, 0)
        const caption =
          pass.state === 'void'
            ? t('holdings.endedVoid')
            : pass.state === 'used_up'
              ? t('holdings.endedUsedUp')
              : join(
                  pass.validUntil && t('holdings.endedExpired', { date: date(pass.validUntil) }),
                  t('holdings.endedLeft', { remaining, granted }),
                )
        return row(pass.id, <TicketIcon />, pass.name, caption)
      }),
    ...memberships
      .filter(({ state }) => state === 'ended' || state === 'void')
      .map((membership) =>
        row(
          membership.id,
          <MembershipIcon />,
          membership.name,
          membership.state === 'void'
            ? t('holdings.endedVoid')
            : t('holdings.endedMembership', { date: date(membership.endsOn) }),
        ),
      ),
    ...vouchers
      .filter(({ state }) => state !== 'usable' && state !== 'preparing')
      .map((voucher) =>
        row(
          voucher.id,
          <GiftIcon />,
          voucher.name,
          voucher.state === 'void'
            ? t('holdings.endedVoid')
            : voucher.state === 'used_up' || voucher.validUntil === null
              ? t('holdings.endedUsedUp')
              : t('holdings.endedExpired', { date: date(voucher.validUntil) }),
        ),
      ),
  ]
}
