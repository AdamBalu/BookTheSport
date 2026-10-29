import { styled } from '@mui/material/styles'

import { mockupTokens, tokens } from 'src/app/tokens'

// The mockup's .avatar: initials on the accent tint.
export const Avatar = styled('span')(({ theme }) => ({
  width: mockupTokens.space.avatar,
  height: mockupTokens.space.avatar,
  borderRadius: '50%',
  flex: '0 0 auto',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: theme.vars.palette.accentTint,
  color: theme.vars.palette.accentStrong,
  fontSize: tokens.type.caption.size,
  fontWeight: mockupTokens.type.groupLabel.weight,
}))
