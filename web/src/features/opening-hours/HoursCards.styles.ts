import { styled } from '@mui/material/styles'

import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

// Mockup .item > .grow: the label on one line (ellipsis) over its caption.
export const RowText = styled('span')({
  display: 'flex',
  flexDirection: 'column',
  flex: `1 1 ${px(mockupTokens.hoursEditor.rowTextBasis)}`,
  minWidth: 0,
  '& > .MuiTypography-subtitle1': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
})
