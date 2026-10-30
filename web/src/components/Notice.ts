import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { tokens } from 'src/app/tokens'

import { InfoNote } from './InfoNote'

// Mockup .bk-note: a booking notice, an info note with the body text and the tighter 12 px block padding.
export const Notice = styled(InfoNote)(({ theme }) => ({
  padding: theme.spacing(6, layout.card),
  ...theme.typography.body1,
  lineHeight: tokens.type.label.lineHeight,
  '& > svg': { flexShrink: 0, marginTop: theme.spacing(0.5) },
  '& b': { fontVariantNumeric: 'tabular-nums' },
}))
