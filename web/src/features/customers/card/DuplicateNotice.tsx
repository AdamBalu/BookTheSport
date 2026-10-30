import { Typography } from '@mui/material'

import { UsersIcon } from 'src/components/icons/icons'
import { PaperButton } from 'src/components/PaperButton'
import { formatPhone } from 'src/utils/phone'

import { Between, FlatCard, FlatStack, Grow, IconRow } from './CustomerCardView.styles'
import { useCardCopy } from './useCardCopy'

import type { ProfileSideDto } from 'src/api/model'

type DuplicateNoticeProps = { duplicates: ProfileSideDto[]; onMerge?: (side: ProfileSideDto) => void }

// G-C12: the profiles that share this customer's phone (at most 3), each with how it began and "Sloučit profily"
// (staff only: support reads without it).
export const DuplicateNotice = ({ duplicates, onMerge }: DuplicateNoticeProps) => {
  const copy = useCardCopy()
  const { t } = copy
  const origin = (side: ProfileSideDto) =>
    t(side.hasAccount ? 'customerCard.duplicates.account' : 'customerCard.duplicates.desk', {
      date: copy.instantDate(side.createdAt),
    })
  const name = (side: ProfileSideDto) => `${side.firstName} ${side.lastName}`
  const phone = (side: ProfileSideDto) => side.phoneE164 && formatPhone(side.phoneE164)
  const mergeButton = (side: ProfileSideDto) =>
    onMerge && (
      <PaperButton
        size="small"
        aria-label={t('customerCard.duplicates.mergeWith', { name: name(side) })}
        onClick={() => {
          onMerge(side)
        }}
      >
        {t('customerCard.duplicates.merge')}
      </PaperButton>
    )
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
        {mergeButton(only)}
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
        <Between key={side.id}>
          <Grow>
            <Typography variant="body1">{name(side)}</Typography>
            <Typography variant="caption" component="p">
              {copy.join(phone(side), origin(side))}
            </Typography>
          </Grow>
          {mergeButton(side)}
        </Between>
      ))}
    </FlatStack>
  )
}
