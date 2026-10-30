import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { Input } from 'src/components/form/FormTextField.styles'

// Mockup .ad-rg in the closure dialog: the day, and the 112 px time beside it.
export const MomentRow = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `minmax(0, 1fr) ${px(mockupTokens.hoursEditor.closureTimeWidth)}`,
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

// Mockup .input.tnum.
export const TimeInput = styled(Input)({ '& input': { fontVariantNumeric: 'tabular-nums' } })
