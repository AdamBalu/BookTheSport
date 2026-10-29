import { styled } from '@mui/material/styles'

import { mockupTokens, tokens } from 'src/app/tokens'
import { useCentre } from 'src/centre/useCentre'
import { initials } from 'src/utils/initials'

const Logo = styled('span')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(5),
  minHeight: tokens.space.minTarget,
  ...theme.typography.body1,
  fontWeight: tokens.type.cardTitle.weight,
  whiteSpace: 'nowrap',
}))

const Mark = styled('span')(({ theme }) => ({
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

// The mockup's .logo: the centre's initials on its accent, then its name (rendered as text, XC-19).
export const CentreLogo = ({ className }: { className?: string }) => {
  const centre = useCentre()
  return (
    <Logo className={className}>
      <Mark aria-hidden>{initials(centre.name)}</Mark>
      {centre.name}
    </Logo>
  )
}
