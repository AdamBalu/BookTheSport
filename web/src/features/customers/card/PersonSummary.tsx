import { Typography } from '@mui/material'

import { Avatar } from 'src/components/Avatar'
import { initials } from 'src/utils/initials'

import { FlatCard, Grow } from './CustomerCardView.styles'

import type { CustomerCardDto } from 'src/api/model'

type PersonSummaryProps = { card: Pick<CustomerCardDto, 'firstName' | 'lastName'>; caption: string }

// Mockup .dialog .card.flat.row: whom a card dialog is about, the avatar, the name and one caption line.
export const PersonSummary = ({ card, caption }: PersonSummaryProps) => (
  <FlatCard>
    <Avatar aria-hidden>{initials(card.firstName, card.lastName)}</Avatar>
    <Grow>
      <Typography variant="subtitle1">{`${card.firstName} ${card.lastName}`}</Typography>
      <Typography variant="caption" component="p">
        {caption}
      </Typography>
    </Grow>
  </FlatCard>
)
