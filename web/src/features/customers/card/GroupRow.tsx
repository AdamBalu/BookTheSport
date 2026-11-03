import { useState } from 'react'
import { Typography } from '@mui/material'

import { useCustomerMembershipsRevoke } from 'src/api/endpoints/customer-desk/customer-desk'
import { mockupTokens } from 'src/app/tokens'
import { useCentreModules } from 'src/centre/useCentre'
import { GroupIcon, MembershipIcon, StudentIcon } from 'src/components/icons/icons'

import { ConfirmDialog } from './ConfirmDialog'
import { isReadOnlyCard } from './customerCard.readOnly'
import { Grow, InlineTextButton, Item } from './CustomerCardView.styles'
import { RemoveMenu } from './RemoveMenu'
import { useCardCopy } from './useCardCopy'
import { useCardFeedback } from './useCardFeedback'

import type { CustomerCardDto, CustomerMembershipDto } from 'src/api/model'

type GroupRowProps = {
  card: CustomerCardDto
  membership: CustomerMembershipDto
  documentGroup: boolean
  onVerify: () => void
}

// One membership (G-C6): the group, until when and who added or verified it; "Ověřit: {group}" on a document group,
// "Odebrat ze skupiny" behind ⋯ where the viewer may revoke it, confirmed first.
export const GroupRow = ({ card, membership, documentGroup, onVerify }: GroupRowProps) => {
  const copy = useCardCopy()
  const { t } = copy
  const feedback = useCardFeedback(card.id)
  const revoke = useCustomerMembershipsRevoke()
  const [confirming, setConfirming] = useState(false)
  const staff = !isReadOnlyCard(card)
  const { reservations } = useCentreModules()
  const name = membership.groupName
  const granted = copy.instantDate(membership.grantedAt)
  const origin = {
    desk_verified: t('customerCard.groups.verified', { date: granted }),
    manual: t('customerCard.groups.added', { date: granted }),
    customer_claimed: t('customerCard.groups.added', { date: granted }),
    membership: t('customerCard.groups.fromMembership'),
    imported: t('customerCard.groups.imported'),
  }[membership.source]
  const byStaff = membership.source === 'desk_verified' || membership.source === 'manual'
  const caption = copy.join(
    membership.validUntil
      ? t('customerCard.groups.until', { date: copy.date(membership.validUntil) })
      : t('customerCard.groups.permanent'),
    origin,
    byStaff && copy.staff(membership.grantedByName),
  )
  const Icon = membership.source === 'membership' ? MembershipIcon : documentGroup ? StudentIcon : GroupIcon
  const confirmRevoke = () => {
    revoke.mutate(
      { customerId: card.id, membershipId: membership.id },
      feedback(t('customerCard.toast.revoked', { name }), () => {
        setConfirming(false)
      }),
    )
  }
  return (
    <Item top>
      <Icon />
      <Grow>
        <Typography variant="subtitle1">{name}</Typography>
        <Typography variant="caption" component="p">
          {caption}
        </Typography>
        {staff && documentGroup && (
          <InlineTextButton variant="text" size="small" onClick={onVerify}>
            {t('checkIn.verify.title', { group: name })}
          </InlineTextButton>
        )}
      </Grow>
      {staff && membership.revocable && (
        <>
          <RemoveMenu
            label={t('customerCard.groups.menu', { name })}
            itemLabel={t('customerCard.groups.revoke')}
            menuWidth={mockupTokens.customerCard.rowMenuWidth}
            onSelect={() => {
              setConfirming(true)
            }}
          />
          <ConfirmDialog
            open={confirming}
            title={t('customerCard.groups.revokeTitle', { name })}
            body={t(reservations ? 'customerCard.groups.revokeBody' : 'customerCard.groups.revokeBodyNoBooking', {
              customer: `${card.firstName} ${card.lastName}`,
              name,
            })}
            confirmLabel={t('customerCard.groups.revokeConfirm')}
            pending={revoke.isPending}
            onConfirm={confirmRevoke}
            onClose={() => {
              setConfirming(false)
            }}
          />
        </>
      )}
    </Item>
  )
}
