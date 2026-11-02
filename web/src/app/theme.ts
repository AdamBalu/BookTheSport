import { createTheme, type CSSObject, type CSSProperties, getLuminance, type Theme } from '@mui/material/styles'

import { basePalette } from './basePalette'
import { DEFAULT_FONT_PAIR, FONT_PAIRS } from './fontPairs'
import { motion, pressable } from './motion'
import { mockupTokens, tokens } from './tokens'

import type { CentreLookDto, SchemePaletteDto } from 'src/api/model'

type CourtSurfaceColors = Record<keyof (typeof mockupTokens.courtSurface)['light'], string>
type Shadows = { card: string; container: string; control: string; popover: string; raised: string }
type TypeScale = { size: number; weight: number; lineHeight: number; letterSpacing?: string }

/* eslint-disable @typescript-eslint/consistent-type-definitions -- MUI theme augmentation merges only through interfaces */
declare module '@mui/material/styles' {
  interface CssThemeVariables {
    enabled: true
  }
  interface Palette {
    accentTint: string
    accentStrong: string
    accentInk: string
    balanceGradient: string
    successTint: string
    warningTint: string
    dangerTint: string
    successSoft: string
    scrim: string
    stripe: string
    courtSurface: CourtSurfaceColors
    raised: string
    controlDisabled: string
    shadow: Shadows
  }
  interface PaletteOptions {
    accentTint?: string
    accentStrong?: string
    accentInk?: string
    balanceGradient?: string
    successTint?: string
    warningTint?: string
    dangerTint?: string
    successSoft?: string
    scrim?: string
    stripe?: string
    courtSurface?: CourtSurfaceColors
    raised?: string
    controlDisabled?: string
    shadow?: Shadows
  }
  interface TypographyVariants {
    figure: CSSProperties
    groupLabel: CSSProperties
    weekday: CSSProperties
    legend: CSSProperties
  }
  interface TypographyVariantsOptions {
    figure?: CSSProperties
    groupLabel?: CSSProperties
    weekday?: CSSProperties
    legend?: CSSProperties
  }
}

declare module '@mui/material/Typography' {
  interface TypographyPropsVariantOverrides {
    figure: true
    groupLabel: true
    weekday: true
    legend: true
  }
}
/* eslint-enable @typescript-eslint/consistent-type-definitions */

const SPACING_UNIT = 2

export const layout = {
  gap: tokens.space.gap / SPACING_UNIT,
  section: tokens.space.section / SPACING_UNIT,
  card: tokens.space.cardPadding / SPACING_UNIT,
  chipY: tokens.space.gap / SPACING_UNIT,
  chipX: (tokens.space.cardPadding * 0.8) / SPACING_UNIT,
  pageInset: mockupTokens.customerNav.pageInset / SPACING_UNIT,
} as const

export const px = (value: number) => `${value.toString()}px`

const scale = ({ size, weight, lineHeight, letterSpacing }: TypeScale): CSSProperties => ({
  fontSize: px(size),
  fontWeight: weight,
  lineHeight,
  ...(letterSpacing ? { letterSpacing } : {}),
})

type Scheme = 'light' | 'dark'

const LIGHT_INK_LUMINANCE = 0.5

// The far stop moves away from the on-accent, so every point of the gradient reads at least as well as the plain fill,
// which the palette already holds to AA, whatever the centre's accent.
const balanceGradient = ({ accent, onAccent }: SchemePaletteDto) => {
  const { angle, shift, farFromLight, farFromDark } = mockupTokens.balanceCard
  const far = getLuminance(onAccent) > LIGHT_INK_LUMINANCE ? farFromLight : farFromDark
  return `linear-gradient(${angle}, ${accent}, color-mix(in oklab, ${accent}, ${far} ${String(shift)}%))`
}

const scheme = (mode: Scheme, accent: SchemePaletteDto) => {
  const color = tokens.color[mode]
  return {
    palette: {
      primary: { main: accent.accent, contrastText: accent.onAccent, dark: accent.accentStrong },
      secondary: { main: accent.secondary, contrastText: accent.onSecondary },
      success: { main: color.success },
      warning: { main: color.warning },
      error: { main: color.danger },
      background: { default: color.canvas, paper: color.surface },
      text: { primary: color.text, secondary: color.textMuted },
      divider: color.border,
      accentTint: accent.accentTint,
      accentStrong: accent.accentStrong,
      accentInk: accent.accentInk,
      balanceGradient: balanceGradient(accent),
      successTint: color.successTint,
      warningTint: mockupTokens.color[mode].warningTint,
      dangerTint: mockupTokens.color[mode].dangerTint,
      successSoft: mockupTokens.color[mode].successSoft,
      scrim: mockupTokens.color[mode].scrim,
      stripe: mockupTokens.stripe[mode],
      courtSurface: mockupTokens.courtSurface[mode],
      raised: color.raised,
      controlDisabled: mockupTokens.color[mode].controlDisabled,
      shadow: {
        card: mode === 'light' ? tokens.shadow.cardLight : tokens.shadow.cardDark,
        // Cards, lists and tables: in light mode the card shadow alone barely parts white from the canvas (owner), so
        // they also take a hairline edge in the border colour.
        container:
          mode === 'light'
            ? `0 0 0 ${px(mockupTokens.space.hairline)} ${color.border}, ${tokens.shadow.cardLight}`
            : tokens.shadow.cardDark,
        // A button without an accent fill: canvas and surface are too close to part it from what is behind it.
        control: `inset 0 0 0 ${px(mockupTokens.space.hairline)} ${mockupTokens.color[mode].controlEdge}`,
        popover: `${mockupTokens.shadow.popover}, ${mode === 'light' ? tokens.shadow.cardLight : tokens.shadow.cardDark}`,
        // Every floating surface (popover, menu, picker): a drop shadow plus a hairline edge, so it lifts off a card.
        raised: `${mode === 'light' ? tokens.shadow.raisedLight : tokens.shadow.raisedDark}, inset 0 0 0 ${px(mockupTokens.space.hairline)} ${color.raisedEdge}`,
      },
    },
  }
}

export const focusRing = (theme: Theme): CSSObject => ({
  '&.Mui-focusVisible, &:focus-visible': {
    outline: `${px(mockupTokens.space.focusRing)} solid ${theme.vars.palette.accentInk}`,
    outlineOffset: px(mockupTokens.space.focusRing),
  },
})

// A scoped theme (the look editor's preview phones) renders one scheme under its own prefix and root selector.
type ThemeScope = { cssVarPrefix?: string; rootSelector?: string; colorSchemeSelector?: string; scheme?: Scheme }

export const createAppTheme = (
  look: Pick<CentreLookDto, 'fontPair' | 'palette'> | null,
  { scheme: only, ...scope }: ThemeScope = {},
): Theme => {
  const palette = look?.palette ?? basePalette
  const fonts = FONT_PAIRS[look?.fontPair ?? DEFAULT_FONT_PAIR]
  return createTheme({
    cssVariables: { colorSchemeSelector: 'class', ...scope },
    colorSchemes: only
      ? { [only]: scheme(only, palette[only]) }
      : { light: scheme('light', palette.light), dark: scheme('dark', palette.dark) },
    ...(only && { defaultColorScheme: only }),
    spacing: SPACING_UNIT,
    shape: { borderRadius: tokens.space.radius },
    typography: {
      fontFamily: fonts.body,
      h1: { ...scale(tokens.type.pageTitle), fontFamily: fonts.heading },
      h2: { ...scale(tokens.type.cardTitle), fontFamily: fonts.heading },
      body1: scale(tokens.type.body),
      button: { ...scale(tokens.type.button), textTransform: 'none' },
      subtitle1: scale(tokens.type.label),
      caption: scale(tokens.type.caption),
      figure: { ...scale(tokens.type.figure), fontVariantNumeric: 'tabular-nums' },
      groupLabel: scale(mockupTokens.type.groupLabel),
      weekday: scale(mockupTokens.type.weekday),
      legend: scale(mockupTokens.type.legend),
    },
    transitions: { easing: { easeOut: motion.ease, easeInOut: motion.ease } },
    components: {
      MuiButtonBase: {
        defaultProps: { disableRipple: true },
        styleOverrides: {
          // A busy control (useBusyControl): its label keeps the room and the accessible name, unseen under the loader.
          root: {
            '&[data-busy]:not([data-done="true"])': {
              WebkitTextFillColor: 'transparent',
              '& > :not([data-busy-loader])': { opacity: 0 },
            },
            '&[data-done="true"] > [data-busy-loader]': { display: 'none' },
          },
        },
      },
      MuiCssBaseline: {
        styleOverrides: (theme: Theme) => ({
          body: {
            backgroundColor: theme.vars.palette.background.default,
            color: theme.vars.palette.text.primary,
            WebkitFontSmoothing: 'antialiased',
          },
          'button, input, select, textarea': { fontFamily: 'inherit' },
        }),
      },
      MuiTypography: {
        defaultProps: {
          variantMapping: { figure: 'p', groupLabel: 'p', weekday: 'span', legend: 'span', subtitle1: 'p' },
        },
        styleOverrides: { caption: ({ theme }) => ({ color: theme.vars.palette.text.secondary }) },
      },
      MuiButton: {
        defaultProps: { disableElevation: true, variant: 'contained' },
        styleOverrides: {
          root: ({ theme }) => ({
            minHeight: px(tokens.space.minTarget),
            height: px(tokens.space.buttonHeight),
            paddingInline: theme.spacing(11),
            borderRadius: theme.shape.borderRadius,
            gap: theme.spacing(4),
            whiteSpace: 'nowrap',
            ...pressable(),
            ...focusRing(theme),
          }),
          sizeSmall: ({ theme }) => ({
            height: px(tokens.space.minTarget),
            paddingInline: theme.spacing(8),
            borderRadius: px(mockupTokens.space.controlRadius),
            ...scale(tokens.type.label),
          }),
          // Disabled still reads as a button: its edge and a fill of its own, the words muted but legible.
          contained: ({ theme }) => ({
            '&.Mui-disabled': {
              backgroundColor: theme.vars.palette.controlDisabled,
              color: theme.vars.palette.text.secondary,
              boxShadow: theme.vars.palette.shadow.control,
            },
          }),
          text: ({ theme }) => ({
            color: theme.vars.palette.accentInk,
            '&:hover': { backgroundColor: theme.vars.palette.accentTint },
            '&.Mui-disabled': { color: theme.vars.palette.text.secondary },
          }),
        },
      },
      MuiIconButton: {
        styleOverrides: {
          root: ({ theme }) => ({
            width: px(tokens.space.minTarget),
            height: px(tokens.space.minTarget),
            borderRadius: px(mockupTokens.space.controlRadius),
            color: theme.vars.palette.text.primary,
            '&:hover': { backgroundColor: theme.vars.palette.accentTint },
            ...pressable(),
            ...focusRing(theme),
          }),
        },
      },
      MuiInputBase: {
        styleOverrides: {
          root: ({ theme }) => ({
            height: px(tokens.space.buttonHeight),
            borderRadius: theme.shape.borderRadius,
            backgroundColor: theme.vars.palette.background.paper,
            boxShadow: theme.vars.palette.shadow.card,
            paddingInline: theme.spacing(layout.card),
            '&.Mui-focused': {
              boxShadow: `inset 0 0 0 ${px(mockupTokens.space.ring)} ${theme.vars.palette.accentInk}`,
            },
          }),
          input: { padding: 0 },
        },
      },
      // Every surface is the flat paper token: no elevation overlay lightening a card above a list in dark mode.
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
      MuiCard: {
        styleOverrides: {
          root: ({ theme }) => ({
            border: 'none',
            boxShadow: theme.vars.palette.shadow.container,
            padding: theme.spacing(layout.card),
          }),
        },
      },
      MuiMenuItem: {
        styleOverrides: {
          root: ({ theme }) => ({
            minHeight: tokens.space.minTarget,
            gap: theme.spacing(5),
            borderRadius: mockupTokens.space.optionRadius,
            ...scale(mockupTokens.type.segment),
            '&:hover': { backgroundColor: theme.vars.palette.accentTint },
          }),
        },
      },
      MuiPopover: {
        styleOverrides: {
          paper: ({ theme }) => ({
            borderRadius: theme.shape.borderRadius,
            backgroundColor: theme.vars.palette.raised,
            boxShadow: theme.vars.palette.shadow.raised,
          }),
        },
      },
      MuiDialog: {
        defaultProps: { slotProps: { paper: { elevation: 0 } } },
        styleOverrides: {
          paper: ({ theme }) => ({
            width: '100%',
            maxWidth: mockupTokens.space.dialogWidth,
            margin: theme.spacing(layout.card),
            borderRadius: tokens.space.radiusContainer,
          }),
        },
      },
      MuiBackdrop: {
        styleOverrides: {
          root: ({ theme }) => ({ '&:not(.MuiBackdrop-invisible)': { backgroundColor: theme.vars.palette.scrim } }),
        },
      },
      MuiTooltip: {
        styleOverrides: {
          tooltip: ({ theme }) => ({
            backgroundColor: theme.vars.palette.text.primary,
            color: theme.vars.palette.background.default,
            borderRadius: px(mockupTokens.space.tooltipRadius),
            padding: theme.spacing(3, 4.5),
            ...scale(mockupTokens.type.tooltip),
          }),
        },
      },
    },
  })
}
