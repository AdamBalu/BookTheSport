import { useTranslation } from 'react-i18next'
import { generatePath, Link } from 'react-router'
import { Typography } from '@mui/material'

import { PRODUCT_CHECKOUT_ROUTE } from 'src/app/routes'
import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { StackCard } from 'src/components/StackCard'
import { StatusBadge } from 'src/components/StatusBadge'
import { centreToday, daysBetween, formatLocalDate } from 'src/utils/localTime'

import { membershipPerks, periodName, renewName } from './passes.format'
import { BetweenRow, Progress, ProgressFill, RenewButton } from './PassesView.styles'

import type { HoldingAllowanceDto, HoldingMembershipDto, HoldingPassDto, ShopProductDto } from 'src/api/model'

const ENDING_SOON_DAYS = 30
const WHOLE = 100

// A service that is not booked online (none bookable, archived, or Rezervace off) says where its uses go: the desk.
const Allowance = ({
  allowance,
  label,
  atDesk,
}: {
  allowance: HoldingAllowanceDto
  label: string
  atDesk: boolean
}) => {
  const { t } = useTranslation()
  const { remaining, usesGranted } = allowance
  return (
    <>
      <BetweenRow>
        <Typography variant="caption">{label}</Typography>
        <Typography variant="subtitle1" component="span" className="tnum">
          {t('passes.usesOf', { left: remaining, all: usesGranted })}
        </Typography>
      </BetweenRow>
      <Progress
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={usesGranted}
        aria-valuenow={remaining}
      >
        <ProgressFill style={{ width: `${String((remaining / usesGranted) * WHOLE)}%` }} />
      </Progress>
      {atDesk && remaining > 0 && (
        <Typography variant="caption" component="p">
          {t('passes.atDesk')}
        </Typography>
      )}
    </>
  )
}

// A pass (screen-account-passes): "Zbývá" for one service, the service's name for several and for a membership's free
// time, which reads as any other pass.
export const PassCard = ({ pass }: { pass: HoldingPassDto }) => {
  const { t, i18n } = useTranslation()
  const named = pass.allowances.length > 1 || pass.fromMembership
  return (
    <StackCard>
      <BetweenRow>
        <Typography variant="h2" component="p">
          {pass.name}
        </Typography>
        <Typography variant="caption" className="tnum">
          {pass.state === 'upcoming'
            ? t('passes.startsOn', { date: formatLocalDate(pass.validFrom, i18n.language, true) })
            : pass.validUntil
              ? t('passes.until', { date: formatLocalDate(pass.validUntil, i18n.language, true) })
              : t('passes.noLimit')}
        </Typography>
      </BetweenRow>
      {pass.allowances.map((allowance) => (
        <Allowance
          key={allowance.id}
          allowance={allowance}
          label={named ? allowance.activityName : t('passes.left')}
          atDesk={!allowance.bookable && !pass.fromMembership}
        />
      ))}
    </StackCard>
  )
}

type MembershipCardProps = { membership: HoldingMembershipDto; shop: readonly ShopProductDto[] }

// A membership (G-V5): the badge in its last 30 days, its dates and what it brings, and "Prodloužit" while the product
// is on sale. A period bought ahead waits with its own dates, no badge and no button.
export const MembershipCard = ({ membership, shop }: MembershipCardProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone } = useCentre()
  const { state, name, startsOn, endsOn, periodMonths, renewProductId } = membership
  const left = daysBetween(centreToday(timezone), endsOn)
  const renewal = state === 'active' ? shop.find(({ id }) => id === renewProductId) : undefined
  const dates =
    state === 'upcoming'
      ? t('passes.membership.fromTo', {
          from: formatLocalDate(startsOn, i18n.language, true),
          to: formatLocalDate(endsOn, i18n.language, true),
        })
      : t('passes.membership.until', { date: formatLocalDate(endsOn, i18n.language, true) })
  return (
    <StackCard>
      <BetweenRow>
        <Typography variant="h2" component="p">
          {name}
        </Typography>
        {state === 'active' && left <= ENDING_SOON_DAYS && (
          <StatusBadge tone="pending">{t('passes.membership.endsIn', { count: left })}</StatusBadge>
        )}
      </BetweenRow>
      <Typography variant="caption" component="p" className="tnum">
        {[periodName(periodMonths, t), dates, membershipPerks(membership, t)].join(' · ')}
      </Typography>
      {renewal && (
        <RenewButton size="small" component={Link} to={generatePath(PRODUCT_CHECKOUT_ROUTE, { productId: renewal.id })}>
          {t('passes.renew', {
            period: renewName(renewal.periodMonths ?? periodMonths, t),
            price: money(renewal.priceMinor),
          })}
        </RenewButton>
      )}
    </StackCard>
  )
}
