import { styled } from '@mui/material/styles'

// Mockup .item > .grow: the label on one line (ellipsis) over its caption.
export const RowText = styled('span')({
  display: 'flex',
  flexDirection: 'column',
  flex: '1 1 120px',
  minWidth: 0,
  '& > .MuiTypography-subtitle1': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
})
