import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// Mockup "p.cap.row": a caption led by its icon (the dialogs' footnotes).
export const CaptionNote = styled('p')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  margin: 0,
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  '& > svg': { flexShrink: 0 },
}))
