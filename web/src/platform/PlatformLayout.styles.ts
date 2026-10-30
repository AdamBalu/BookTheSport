import { styled } from '@mui/material/styles'

import { Logo } from 'src/components/CentreLogo.styles'

// Mockup .sidebar .logo: the BT mark and the product name, 18 px above the navigation.
export const BrandLogo = styled(Logo)(({ theme }) => ({
  [theme.breakpoints.up('md')]: { margin: theme.spacing(0, 3, 9) },
}))
