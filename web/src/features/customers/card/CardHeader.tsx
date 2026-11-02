import { IconButton, Typography } from '@mui/material'

import { useCentreModules } from 'src/centre/useCentre'
import { EditIcon, MailIcon, PhoneIcon, StudentIcon, TagIcon, UserIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'
import { formatCustomerNumber } from 'src/utils/customerNumber'
import { initials } from 'src/utils/initials'
import { formatPhone } from 'src/utils/phone'

import { CardActionRow } from './CardActionRow'
import { CardMenu } from './CardMenu'
import { isDocumentGroup } from './customerCard.groups'
import { Badges, CardAvatar, ContactLine, HeaderCard, HeaderRow, Identity } from './CustomerCardView.styles'
import { useCardCopy } from './useCardCopy'

import type { CustomerCardDto } from 'src/api/model'

type CardHeaderProps = {
  card: CustomerCardDto
  onEditContact: () => void
  onSell: () => void
  onBlock: () => void
  onMerge: () => void
  onAnonymise: () => void
}

// G-C2: the avatar, the name, the contact line (a desk profile says it has no account and when the desk created it)
// and the badges (block, groups, debt, as G-C3 draws them); edit and ⋯ for staff, nothing for support (G-C13). An imported
// profile says since when, on one caption line (G-M5).
export const CardHeader = ({ card, onEditContact, onSell, onBlock, onMerge, onAnonymise }: CardHeaderProps) => {
  const copy = useCardCopy()
  const { t } = copy
  const number = t('customerCard.header.number', { number: formatCustomerNumber(card.customerNumber) })
  const [year = '', month = ''] = card.customerSince.split('-')
  const { reservations, studentStatus } = useCentreModules()
  const groupBadges = card.groups.map((membership) => ({
    membership,
    documentGroup: studentStatus && isDocumentGroup(card, membership.groupId),
  }))
  return (
    <HeaderCard>
      <HeaderRow>
        <CardAvatar aria-hidden>{initials(card.firstName, card.lastName)}</CardAvatar>
        <Identity>
          <Typography variant="h1">{`${card.firstName} ${card.lastName}`}</Typography>
          <ContactLine>
            {card.phoneE164 && (
              <span>
                <PhoneIcon />
                <span className="tnum">{formatPhone(card.phoneE164)}</span>
              </span>
            )}
            {card.email && (
              <span>
                <MailIcon />
                {card.email}
              </span>
            )}
            <span>
              <TagIcon />
              <span className="tnum">
                {card.hasAccount
                  ? copy.join(number, t('customerCard.header.since', { month: Number(month), year }))
                  : number}
              </span>
            </span>
            {!card.hasAccount && (
              <span>
                <UserIcon />
                {t('customerCard.header.deskProfile', { date: copy.date(card.customerSince) })}
              </span>
            )}
          </ContactLine>
          {card.importedAt && (
            <Typography variant="caption" component="p" className="tnum">
              {t('customerCard.header.imported', { date: copy.instantDate(card.importedAt) })}
            </Typography>
          )}
          {(card.blocked !== null || card.debt.owedMinor > 0 || card.groups.length > 0) && (
            <Badges>
              {card.blocked && (
                <StatusBadge tone="danger">
                  {t(reservations ? 'customers.badge.blocked' : 'customers.badge.blockedSales')}
                </StatusBadge>
              )}
              {groupBadges.map(({ membership, documentGroup }) => (
                <StatusBadge key={membership.id} tone="accent">
                  {documentGroup && <StudentIcon />}
                  {membership.validUntil
                    ? t('customers.badge.groupUntil', {
                        name: membership.groupName,
                        date: copy.date(membership.validUntil),
                      })
                    : membership.groupName}
                </StatusBadge>
              ))}
              {card.debt.owedMinor > 0 && (
                <StatusBadge tone="pending">
                  {t('customers.badge.debt', { amount: copy.money(card.debt.owedMinor) })}
                </StatusBadge>
              )}
            </Badges>
          )}
        </Identity>
        {!card.viewer.support && (
          <>
            <IconButton aria-label={t('customerCard.header.editContact')} onClick={onEditContact}>
              <EditIcon />
            </IconButton>
            <CardMenu card={card} onBlock={onBlock} onMerge={onMerge} onAnonymise={onAnonymise} />
          </>
        )}
      </HeaderRow>
      <CardActionRow card={card} onSell={onSell} />
    </HeaderCard>
  )
}
