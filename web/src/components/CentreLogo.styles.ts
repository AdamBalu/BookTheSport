import { styled } from '@mui/material/styles'

import { mockupTokens, tokens } from 'src/app/tokens'

export const Logo = styled('span')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(5),
  minHeight: tokens.space.minTarget,
  ...theme.typography.body1,
  fontWeight: tokens.type.cardTitle.weight,
  whiteSpace: 'nowrap',
}))

export const Mark = styled('span')(({ theme }) => ({
  width: mockupTokens.space.logoMark,
  height: mockupTokens.space.logoMark,
  borderRadius: mockupTokens.space.optionRadius,
  backgroundColor: theme.vars.palette.primary.main,
  color: theme.vars.palette.primary.contrastText,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: mockupTokens.type.segment.size,
}))

export const LogoImage = styled('img')({
  width: 'auto',
  height: mockupTokens.space.logoMark,
  borderRadius: mockupTokens.space.optionRadius,
  objectFit: 'contain',
})
