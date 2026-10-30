import { styled } from '@mui/material/styles'

import { mockupTokens, tokens } from 'src/app/tokens'

export const Logo = styled('span')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(5),
  minHeight: tokens.space.minTarget,
  ...theme.typography.body1,
  fontWeight: tokens.type.cardTitle.weight,
  minWidth: 0,
}))

// A long name shortens with an ellipsis instead of pushing the app bar's action off a phone screen (XC-24).
export const Name = styled('span')({
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
})

export const Mark = styled('span')(({ theme }) => ({
  flexShrink: 0,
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
  flexShrink: 0,
  width: 'auto',
  height: mockupTokens.space.logoMark,
  borderRadius: mockupTokens.space.optionRadius,
  objectFit: 'contain',
})
