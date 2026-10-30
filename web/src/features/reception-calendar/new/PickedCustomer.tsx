import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { Avatar } from 'src/components/Avatar'
import { HitBadges } from 'src/components/customer-search/HitBadges'
import { useHitBadges } from 'src/components/customer-search/useHitBadges'
import { AlertIcon, CloseIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { StatusBadge } from 'src/components/StatusBadge'
import { initials } from 'src/utils/initials'
import { formatPhone } from 'src/utils/phone'

import { BadgeRow, FlatCard, Grow } from './NewBookingDialog.styles'

import type { PickedCustomer as Picked } from 'src/components/customer-search/useCustomerSearch'

const WARNING_BADGES = new Set(['blocked', 'limited', 'debt'])

type PickedCustomerProps = { customer: Picked; onRemove: () => void }

// The picked customer (mockup .card.flat.row with the accent ring): initials, name, phone, the groups, remove; under it
// the picker's standing and debt badges and the note that they do not stop a desk booking (G-R15, §2.3).
export const PickedCustomer = ({ customer, onRemove }: PickedCustomerProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const warnings = useHitBadges()(customer).filter((badge) => WARNING_BADGES.has(badge.key))
  const notes = [
    customer.standing === 'blocked' && t('receptionBooking.new.warnBlocked'),
    customer.standing === 'limited' && t('receptionBooking.new.warnLimited'),
    customer.owedMinor > 0 && t('receptionBooking.new.warnDebt', { amount: money(customer.owedMinor) }),
  ].filter(Boolean)
  return (
    <>
      <FlatCard ring="accent">
        <Avatar aria-hidden>{initials(customer.firstName, customer.lastName)}</Avatar>
        <Grow>
          <Typography variant="subtitle1">{`${customer.firstName} ${customer.lastName}`}</Typography>
          {customer.phoneE164 && (
            <Typography variant="caption" component="p">
              {formatPhone(customer.phoneE164)}
            </Typography>
          )}
        </Grow>
        {customer.groups.length > 0 && (
          <BadgeRow>
            {customer.groups.map((group) => (
              <StatusBadge key={group.groupId} tone="accent">
                {group.name}
              </StatusBadge>
            ))}
          </BadgeRow>
        )}
        <IconButton aria-label={t('receptionBooking.new.removeCustomer')} onClick={onRemove}>
          <CloseIcon />
        </IconButton>
      </FlatCard>
      {warnings.length > 0 && <HitBadges badges={warnings} />}
      {notes.length > 0 && (
        <Notice tone="caution" role="note">
          <AlertIcon />
          <div>
            <Typography variant="body1">{notes.join(' · ')}</Typography>
            <Typography variant="caption" component="p">
              {t('receptionBooking.new.warnNote')}
            </Typography>
          </div>
        </Notice>
      )}
    </>
  )
}
