import { styled } from '@mui/material/styles'

import { mockupTokens, tokens } from 'src/app/tokens'

const { space, type } = mockupTokens

export const LogoMarkInitials = styled('span')(({ theme }) => ({
  flex: '0 0 auto',
  width: space.heroLogo,
  height: space.heroLogo,
  borderRadius: tokens.space.radius,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: theme.vars.palette.primary.main,
  color: theme.vars.palette.primary.contrastText,
  fontSize: type.heroLogo.size,
  fontWeight: type.heroLogo.weight,
  lineHeight: type.heroLogo.lineHeight,
}))

export const LogoMarkImage = styled('img')({
  flex: '0 0 auto',
  width: 'auto',
  height: space.heroLogo,
  borderRadius: tokens.space.radius,
  objectFit: 'contain',
})
