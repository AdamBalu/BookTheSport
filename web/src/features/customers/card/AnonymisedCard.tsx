import { Typography } from '@mui/material'

import { useCentreModules } from 'src/centre/useCentre'
import { TagIcon, UserIcon } from 'src/components/icons/icons'
import { SectionColumn } from 'src/components/SectionColumn'
import { StatusBadge } from 'src/components/StatusBadge'

import { Badges, CardAvatar, Columns, ContactLine, HeaderCard, HeaderRow, Identity } from './CustomerCardView.styles'
import { DebtCard } from './DebtCard'
import { GroupsList } from './GroupsList'
import { NotesList } from './NotesList'
import { PaymentsSection } from './PaymentsSection'
import { UpcomingBookings } from './UpcomingBookings'
import { useCardCopy } from './useCardCopy'

import type { CustomerCardDto } from 'src/api/model'

// G-D3: an anonymised profile, read-only: the fixed label (D1), since when it was at the centre, the badge with its
// date, and the history that stays. A debt left without a name stays a figure (v1 settles nothing here).
export const AnonymisedCard = ({ card, anonymisedAt }: { card: CustomerCardDto; anonymisedAt: string }) => {
  const copy = useCardCopy()
  const { t } = copy
  const { reservations } = useCentreModules()
  const [year = '', month = ''] = card.customerSince.split('-')
  return (
    <>
      <HeaderCard>
        <HeaderRow>
          <CardAvatar aria-hidden>
            <UserIcon />
          </CardAvatar>
          <Identity>
            <Typography variant="h1">{t('customers.anonymise.name')}</Typography>
            <ContactLine>
              <span>
                <TagIcon />
                <span className="tnum">{t('customerCard.header.since', { month: Number(month), year })}</span>
              </span>
            </ContactLine>
            <Badges>
              <StatusBadge tone="neutral">{t('customers.anonymise.badge')}</StatusBadge>
              <Typography variant="caption" className="tnum">
                {copy.instantDate(anonymisedAt)}
              </Typography>
            </Badges>
          </Identity>
        </HeaderRow>
      </HeaderCard>
      <Columns>
        <SectionColumn>
          <DebtCard debt={card.debt} bookable={false} />
          {reservations && <UpcomingBookings card={card} />}
          <PaymentsSection card={card} readOnly />
        </SectionColumn>
        <SectionColumn>
          <GroupsList card={card} />
          <NotesList card={card} />
        </SectionColumn>
      </Columns>
    </>
  )
}
