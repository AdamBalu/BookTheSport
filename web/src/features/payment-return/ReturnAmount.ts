import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

const ROW_END = 2

// A row ends flush for a badge or a control; a bare figure keeps the card's padding.
export const ReturnAmount = styled('span')(({ theme }) => ({
  ...theme.typography.subtitle1,
  fontVariantNumeric: 'tabular-nums',
  paddingRight: theme.spacing(layout.card - ROW_END),
}))
