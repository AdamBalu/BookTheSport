import { ButtonBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { focusRing } from 'src/app/theme'
import { tokens } from 'src/app/tokens'
import { StackCard } from 'src/components/StackCard'

// Mockup .card.stack centred around the code, its title at the start.
export const CodeCard = styled(StackCard)({ alignItems: 'center', textAlign: 'center' })

export const CodeTitle = styled('div')({ alignSelf: 'flex-start' })

export const EnlargeButton = styled(ButtonBase)(({ theme }) => ({
  borderRadius: tokens.space.radius,
  ...focusRing(theme),
}))

export const EnlargedCode = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: theme.spacing(4),
  textAlign: 'center',
}))
