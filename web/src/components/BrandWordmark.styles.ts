import { styled } from '@mui/material/styles'

// The product's wordmark: its first and last words at the logo's weight, the small word between them quiet, on the
// baseline, so the name reads as two words with a soft link.
export const Quiet = styled('span')(({ theme }) => ({
  margin: '0 0.12em 0 0.1em',
  fontSize: '0.62em',
  fontWeight: theme.typography.fontWeightMedium,
  color: theme.vars.palette.text.secondary,
}))

export const Words = styled('span')({ whiteSpace: 'nowrap' })
