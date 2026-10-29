import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

export const ReadOnly = styled('div')({
  display: 'flex',
  flexDirection: 'column',
  minWidth: 0,
  overflowWrap: 'anywhere',
})

export const RowText = styled('div')({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 })

// Mockup "p.cap.row" with the shield icon.
export const Note = styled('p')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  margin: 0,
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
}))
