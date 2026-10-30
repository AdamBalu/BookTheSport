import { styled } from '@mui/material/styles'

import { CentreLogo } from 'src/components/CentreLogo'

export const SidebarLogo = styled(CentreLogo)(({ theme }) => ({
  [theme.breakpoints.up('md')]: { margin: theme.spacing(0, 3, 9) },
}))

// Mockup .ad-navcap: the "Nastavení" group label, shown in the desktop sidebar only.
export const NavCaption = styled('p')(({ theme }) => ({
  display: 'none',
  margin: 0,
  ...theme.typography.groupLabel,
  color: theme.vars.palette.text.secondary,
  padding: theme.spacing(0, 6, 2),
  [theme.breakpoints.up('md')]: { display: 'block' },
}))
