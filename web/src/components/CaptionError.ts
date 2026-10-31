import { styled } from '@mui/material/styles'

import { mockupTokens } from 'src/app/tokens'

const { space } = mockupTokens

// Mockup .cap.ad-err: one line of error under what it refers to, with its alert icon.
export const CaptionError = styled('p')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(3),
  margin: 0,
  ...theme.typography.caption,
  color: theme.vars.palette.error.main,
  '& > svg': { width: space.checkIcon, height: space.checkIcon, flexShrink: 0 },
}))
