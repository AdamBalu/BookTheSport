import { styled } from '@mui/material/styles'

import { focusRing } from 'src/app/theme'
import { tokens } from 'src/app/tokens'

import { Button } from './Button'

// Mockup .btn.text.sm that opens more of a list: left-aligned, its chevron turning while the list is open.
export const DisclosureButton = styled(Button)(({ theme }) => ({
  alignSelf: 'flex-start',
  '& svg': { transition: `transform ${String(tokens.motion.state)}ms ${tokens.motion.ease}` },
  '&[aria-expanded="true"] svg': { transform: 'rotate(180deg)' },
  ...focusRing(theme),
}))
