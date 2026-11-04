import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { CaptionError } from 'src/components/CaptionError'
import { ListRow } from 'src/components/ListSurface.styles'
import { StatusBadge } from 'src/components/StatusBadge'

const { bookingRules, space } = mockupTokens

const COLUMNS = {
  value: `minmax(0, 1fr) ${px(bookingRules.valueColumn)}`,
  stepper: 'minmax(0, 1fr) auto',
  wide: `minmax(0, 1fr) ${px(bookingRules.wideValueColumn)}`,
  tier: `minmax(0, 1fr) ${px(bookingRules.valueColumn)} ${px(bookingRules.valueColumn)} ${px(bookingRules.actionColumn)}`,
} as const

// Mockup .ad-rg: a label and its cells on one grid; `off` dims a row whose rule is off (mockup .ad-off).
export const RuleRow = styled('div', { shouldForwardProp: (prop) => prop !== 'columns' && prop !== 'off' })<{
  columns: keyof typeof COLUMNS
  off?: boolean
}>(({ theme, columns, off = false }) => ({
  display: 'grid',
  gridTemplateColumns: COLUMNS[columns],
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  // The row dims as a whole; its disabled cell does not dim a second time.
  ...(off && { opacity: space.disabledOpacity, '& .Mui-disabled': { opacity: 1 } }),
}))

// Mockup .ad-rg.cap: the tier table's column names.
export const TierHead = styled(RuleRow)(({ theme }) => ({
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
}))

export const NoThreshold = styled('span')(({ theme }) => ({
  textAlign: 'center',
  color: theme.vars.palette.text.secondary,
}))

// Mockup .row.wrap (6 px apart, 6 px under the label): the chosen sports or groups.
export const ChosenBadges = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(3),
  marginTop: theme.spacing(3),
}))

export const GrowText = styled(Typography)({ flex: 1, minWidth: 0 }) as typeof Typography

// Mockup .list .item: 14 px above and below, the card padding at both ends.
export const PayLaterRow = styled(ListRow)(({ theme }) => ({ padding: theme.spacing(7, layout.card) }))

// A dialog row's own message (G45): the row wraps and the line takes its full width.
export const RowError = styled(CaptionError)({ flexBasis: '100%' })

export const WrapRow = styled(PayLaterRow)({ flexWrap: 'wrap' })

// The stepper's value in the card title's type (mockup .t-card.tnum), a 44 px column.
export const StepValue = styled('span')(({ theme }) => ({
  ...theme.typography.h2,
  minWidth: tokens.space.minTarget,
  textAlign: 'center',
  fontVariantNumeric: 'tabular-nums',
}))

// Mockup .badge beside its option's title, 6 px off it.
export const RecommendedBadge = styled(StatusBadge)(({ theme }) => ({ marginLeft: theme.spacing(3) }))

// Mockup .stack: the title of the paired tablets and their list.
export const KioskStack = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

// Mockup .lbl.tnum: the date a tablet was paired.
export const KioskDate = styled('p')(({ theme }) => ({
  ...theme.typography.subtitle1,
  margin: 0,
  fontVariantNumeric: 'tabular-nums',
}))

// Mockup .card.flat with a caption: no tablet paired yet.
export const EmptyKiosks = styled('p')(({ theme }) => ({
  ...theme.typography.caption,
  margin: 0,
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
  color: theme.vars.palette.text.secondary,
}))

// A rule of "Další pravidla" on one line (plan §3): its label and caption, then its controls; on a phone the controls
// wrap under the label as a whole.
export const RuleLine = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  '& > :first-of-type': { flex: '1 1 240px', minWidth: 0 },
}))

export const RuleControls = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `minmax(0, 1fr) ${px(mockupTokens.bookingRules.wideValueColumn)}`,
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  flex: '1 1 320px',
  maxWidth: px(mockupTokens.bookingRules.moreControlsWidth),
  // On a phone the mode label gets the whole row, so "Před první rezervací" reads in full.
  [theme.breakpoints.down('sm')]: { gridTemplateColumns: 'minmax(0, 1fr)' },
}))

// "Další pravidla": the disclosure and the one caption naming the rules there that are on.
export const MoreHead = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
}))
