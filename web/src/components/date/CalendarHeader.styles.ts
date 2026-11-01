import { styled } from '@mui/material/styles'

import { Button } from 'src/components/Button'

export const Header = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  marginBottom: theme.spacing(4),
  '& > :only-child': { marginInline: 'auto' },
}))

// The month name of a yearless calendar opens its month view; it reads as the plain month title.
export const MonthButton = styled(Button)(({ theme }) => ({
  ...theme.typography.subtitle1,
  color: theme.vars.palette.text.primary,
}))
