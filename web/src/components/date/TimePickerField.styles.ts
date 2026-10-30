import { styled } from '@mui/material/styles'

import { Input } from 'src/components/form/FormTextField.styles'

// Mockup .input.tnum with the clock at its end (an .ad-sel's icon slot).
export const TimeInput = styled(Input)(({ theme }) => ({
  width: '100%',
  paddingInlineEnd: theme.spacing(2),
  '& input': { fontVariantNumeric: 'tabular-nums' },
  '& .MuiIconButton-root': { color: theme.vars.palette.text.secondary },
}))

export const ClockSurface = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'center',
  padding: theme.spacing(1),
}))
