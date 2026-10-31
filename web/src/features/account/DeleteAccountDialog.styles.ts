import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { ListRow } from 'src/components/ListSurface.styles'
import { Notice } from 'src/components/Notice'

// Mockup .card.row.wrap on the warning tint: the line, then its link on the same row while it fits.
export const BlockerNotice = styled(Notice)(({ theme }) => ({
  flexWrap: 'wrap',
  alignItems: 'center',
  '& > span': { flex: 1, minWidth: theme.spacing(100) },
}))

// Mockup .item on the warning tint: the centre that holds the deletion back, with what holds it back under its name.
export const BlockedRow = styled(ListRow)(({ theme }) => ({
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(6, layout.card),
  backgroundColor: theme.vars.palette.warningTint,
  '& > svg': { flexShrink: 0, color: theme.vars.palette.warning.main },
  '& b, & .tnum': { fontVariantNumeric: 'tabular-nums' },
}))

export const BlockerLine = styled('p')({ margin: 0 })

export const LoadFailed = styled(EmptyBlock)(({ theme }) => ({
  padding: theme.spacing(6, 0),
  '& > svg': { color: theme.vars.palette.error.main },
}))

export const LoadingLines = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))
