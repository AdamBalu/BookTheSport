import { styled } from '@mui/material/styles'

// Mockup .select-btn in the page .stack: stretched across the column, its content kept at the start.
export const ScopeBar = styled('div')({
  display: 'flex',
  flexDirection: 'column',
  '& > .MuiButtonBase-root': { justifyContent: 'flex-start' },
})
