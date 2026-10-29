// src/app/theme.ts — the bridge; extend HERE when a value is missing, never inline in a component
import { createTheme } from '@mui/material/styles'

import { tokens } from './tokens'

export const theme = createTheme({
  cssVariables: true, // required — emits the palette as --mui-* custom properties
  palette: {
    primary: { main: tokens.primary },
    success: { main: tokens.success },
    warning: { main: tokens.warning },
    error: { main: tokens.error },
    background: { default: tokens.bg, paper: tokens.paper },
    divider: tokens.divider,
  },
  shape: { borderRadius: tokens.radius },
  spacing: 8, // theme.spacing(n) everywhere — no raw px in components
})
