import { Typography } from '@mui/material'

import { UsersIcon } from 'src/components/icons/icons'
import { formatPhone } from 'src/utils/phone'

import { FlatCard, FlatStack, Grow, IconRow } from './CustomerCardView.styles'
import { useCardCopy } from './useCardCopy'

import type { ProfileSideDto } from 'src/api/model'

// G-C12: the profiles that share this customer's phone (at most 3), each with how it began. "Sloučit profily" comes
// with the merge dialog.
export const DuplicateNotice = ({ duplicates }: { duplicates: ProfileSideDto[] }) => {
  const copy = useCardCopy()
  const { t } = copy
  const origin = (side: ProfileSideDto) =>
    t(side.hasAccount ? 'customerCard.duplicates.account' : 'customerCard.duplicates.desk', {
      date: copy.instantDate(side.createdAt),
    })
  const name = (side: ProfileSideDto) => `${side.firstName} ${side.lastName}`
  const phone = (side: ProfileSideDto) => side.phoneE164 && formatPhone(side.phoneE164)
  const [only] = duplicates
  if (!only) return null
  if (duplicates.length === 1) {
    return (
      <FlatCard>
        <UsersIcon />
        <Grow>
          <Typography variant="subtitle1">{t('customerCard.duplicates.one')}</Typography>
          <Typography variant="caption" component="p">
            {copy.join(name(only), phone(only), origin(only))}
          </Typography>
        </Grow>
      </FlatCard>
    )
  }
  return (
    <FlatStack>
      <IconRow>
        <UsersIcon />
        <Typography variant="subtitle1" className="grow">
          {t('customerCard.duplicates.several', { count: duplicates.length })}
        </Typography>
      </IconRow>
      {duplicates.map((side) => (
        <Grow key={side.id}>
          <Typography variant="body1">{name(side)}</Typography>
          <Typography variant="caption" component="p">
            {copy.join(phone(side), origin(side))}
          </Typography>
        </Grow>
      ))}
    </FlatStack>
  )
}
