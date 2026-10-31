import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { CaptionError } from 'src/components/CaptionError'
import { ListRow } from 'src/components/ListSurface.styles'
import { StatusBadge } from 'src/components/StatusBadge'

const { bookingRules, fieldSave, space } = mockupTokens
const slot = px(fieldSave.slotWidth)

// Each saving control is followed by its status slot (screen-component-field-save).
const COLUMNS = {
  value: `minmax(0, 1fr) ${px(bookingRules.valueColumn)} ${slot}`,
  stepper: `minmax(0, 1fr) auto ${slot}`,
  wide: `minmax(0, 1fr) ${px(bookingRules.wideValueColumn)} ${slot}`,
  reminder: `minmax(0, 1fr) ${px(bookingRules.reminderColumn)} ${slot}`,
  tier: `minmax(0, 1fr) ${px(bookingRules.valueColumn)} ${px(bookingRules.valueColumn)} ${slot} ${px(bookingRules.actionColumn)}`,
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

// G-N1-phone: the label takes its own line above the cell, which then fills the row.
export const ReminderRow = styled(RuleRow)(({ theme }) => ({
  [theme.breakpoints.down('sm')]: {
    gridTemplateColumns: `minmax(0, 1fr) ${slot}`,
    '& > p': { gridColumn: '1 / -1' },
  },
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
