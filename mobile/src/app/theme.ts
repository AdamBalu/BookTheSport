import { MD3LightTheme, type MD3Theme } from 'react-native-paper'

import { tokens } from './tokens'

// src/app/theme.ts — the bridge; extend HERE when a value is missing, never inline in a component
export const theme: MD3Theme = {
  ...MD3LightTheme,
  roundness: tokens.radius,
  colors: {
    ...MD3LightTheme.colors,
    primary: tokens.primary,
    background: tokens.bg,
    surface: tokens.paper,
    outlineVariant: tokens.divider,
    error: tokens.error,
  },
}

/** Layout spacing in multiples of the token unit — no raw px in components. */
export const spacing = (n: number) => n * tokens.spacingUnit
