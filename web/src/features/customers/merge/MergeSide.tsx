import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { Avatar } from 'src/components/Avatar'
import { HiddenInput } from 'src/components/form/SelectableCard.styles'
import { CheckIcon, MailIcon, PhoneIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'
import { initials } from 'src/utils/initials'
import { wallClock } from 'src/utils/localTime'
import { formatPhone } from 'src/utils/phone'

import { useCardCopy } from '../card/useCardCopy'
import { ContactLines, CornerCheck, SideBadges, SideCard, SideHead } from './MergeDialog.styles'

import type { ProfileSideDto } from 'src/api/model'

const NONE = '—'

type MergeSideProps = {
  side: ProfileSideDto
  name: string
  // stays: the survivor; merges: the duplicate; account: a refused pair, where neither does.
  role: 'stays' | 'merges' | 'account'
  // Staff choose the survivor only when neither profile has an account.
  selectable: boolean
  onSelect: () => void
}

// One profile of G-M1: who, since when and how (account or desk), the contact, and what the merge does with it.
export const MergeSide = ({ side, name, role, selectable, onSelect }: MergeSideProps) => {
  const copy = useCardCopy()
  const { t } = copy
  const { timezone } = useCentre()
  const [year, month] = wallClock(side.createdAt, timezone).date.split('-').map(Number)
  return (
    <SideCard flat>
      <HiddenInput
        type="radio"
        name={name}
        value={side.id}
        checked={role === 'stays'}
        disabled={!selectable}
        onChange={onSelect}
        aria-label={`${side.firstName} ${side.lastName}`}
      />
      {(selectable || role === 'stays') && (
        <CornerCheck round aria-hidden>
          <CheckIcon />
        </CornerCheck>
      )}
      <SideHead>
        <Avatar aria-hidden>{initials(side.firstName, side.lastName)}</Avatar>
        <div>
          <Typography variant="subtitle1">{`${side.firstName} ${side.lastName}`}</Typography>
          <Typography variant="caption" component="p">
            {side.hasAccount
              ? t('customerMerge.side.account', { month, year })
              : t('customerCard.header.deskProfile', { date: copy.instantDate(side.createdAt) })}
          </Typography>
        </div>
      </SideHead>
      <ContactLines>
        <p>
          <PhoneIcon />
          <span>{side.phoneE164 ? formatPhone(side.phoneE164) : NONE}</span>
        </p>
        <p>
          <MailIcon />
          <span>{side.email ?? NONE}</span>
        </p>
      </ContactLines>
      <SideBadges>
        {role === 'stays' && <StatusBadge tone="done">{t('customerMerge.side.stays')}</StatusBadge>}
        {role === 'merges' && <StatusBadge tone="neutral">{t('customerMerge.side.merges')}</StatusBadge>}
        {role === 'account' && <StatusBadge tone="neutral">{t('customerMerge.side.hasAccount')}</StatusBadge>}
      </SideBadges>
    </SideCard>
  )
}
