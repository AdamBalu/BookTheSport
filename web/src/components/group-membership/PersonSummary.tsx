import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { tokens } from 'src/app/tokens'
import { Avatar } from 'src/components/Avatar'
import { initials } from 'src/utils/initials'

const Flat = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
  '& > .grow': {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(2),
    overflowWrap: 'anywhere',
  },
}))

type PersonSummaryProps = { name: string; caption: string }

// Mockup .dialog .card.flat.row: whom a dialog about a customer is about, the avatar, the name and one caption line.
export const PersonSummary = ({ name, caption }: PersonSummaryProps) => (
  <Flat>
    <Avatar aria-hidden>{initials(name)}</Avatar>
    <div className="grow">
      <Typography variant="subtitle1">{name}</Typography>
      <Typography variant="caption" component="p">
        {caption}
      </Typography>
    </div>
  </Flat>
)
