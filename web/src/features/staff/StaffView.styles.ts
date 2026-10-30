import { Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { DataTable } from 'src/components/DataTable.styles'

const { space } = mockupTokens
// Long e-mails wrap inside the name column; below this width the table scrolls in its frame instead.
const NAME_COLUMN_MIN_WIDTH = 240

export const Table = styled(DataTable)({
  '& td:first-of-type': { minWidth: NAME_COLUMN_MIN_WIDTH, whiteSpace: 'normal', overflowWrap: 'break-word' },
  // Deactivated members stay listed, muted (design §8); their action menu keeps full contrast.
  '& tr.deactivated td:not(:last-of-type)': { opacity: space.disabledOpacity },
})

export const Person = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

export const Badges = styled('div')(({ theme }) => ({ display: 'flex', gap: theme.spacing(3) }))

export const RoleCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  '& > div': { display: 'flex', alignItems: 'center', gap: theme.spacing(layout.gap) },
}))
