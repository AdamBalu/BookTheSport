import { Link } from 'react-router'
import { styled } from '@mui/material/styles'

import { focusRing, px } from 'src/app/theme'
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

const { logoNameLong, logoNameLongPhone } = mockupTokens.type

// A name wraps instead of pushing the app bar's action off a phone screen: a long one at the label size, and on a
// phone smaller over up to three lines, so it stays whole at 375 px; only past that does it end in an ellipsis (XC-24).
export const Name = styled('span', { shouldForwardProp: (prop) => prop !== 'long' })<{ long?: boolean }>(
  ({ theme, long = false }) => ({
    minWidth: 0,
    overflow: 'hidden',
    display: '-webkit-box',
    WebkitBoxOrient: 'vertical',
    WebkitLineClamp: 2,
    whiteSpace: 'normal',
    ...(long && {
      fontSize: px(logoNameLong.size),
      fontWeight: logoNameLong.weight,
      lineHeight: logoNameLong.lineHeight,
      [theme.breakpoints.down('md')]: {
        WebkitLineClamp: 3,
        fontSize: px(logoNameLongPhone.size),
        lineHeight: logoNameLongPhone.lineHeight,
      },
    }),
  }),
)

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

// The logo as the way back to the centre's public home (mockup .cd-top a.logo): the logo's look, no link styling.
export const HomeLink = styled(Link)(({ theme }) => ({
  display: 'flex',
  minWidth: 0,
  color: 'inherit',
  textDecoration: 'none',
  borderRadius: mockupTokens.space.optionRadius,
  ...focusRing(theme),
}))
