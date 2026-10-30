import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { columnsGrid } from 'src/components/ColumnsGrid'
import { ListRow } from 'src/components/ListSurface.styles'

const { bookingRules, space } = mockupTokens

// The rules page's two columns: holds, pay later and refunds left; fees, repeat cancels and the note right.
export const RulesForm = styled('form')(({ theme }) => columnsGrid(theme))

const COLUMNS = {
  value: `minmax(0, 1fr) ${px(bookingRules.valueColumn)}`,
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

// Mockup .cap.ad-err: one line under the tiers with its alert icon.
export const TierError = styled('p')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(3),
  margin: 0,
  ...theme.typography.caption,
  color: theme.vars.palette.error.main,
  '& > svg': { width: space.checkIcon, height: space.checkIcon, flexShrink: 0 },
}))

// Mockup .row.wrap (6 px apart, 6 px under the label): the chosen sports or groups.
export const ChosenBadges = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(3),
  marginTop: theme.spacing(3),
}))

// "Uložit změny" keeps its width while it reads "Ukládám…": both labels share one cell, only one is visible.
export const SaveLabels = styled('span')({
  display: 'grid',
  '& > *': { gridArea: '1 / 1' },
  '& > [aria-hidden="true"]': { visibility: 'hidden' },
})

export const GrowText = styled(Typography)({ flex: 1, minWidth: 0 }) as typeof Typography

// Mockup .list .item: 14 px above and below, the card padding at both ends.
export const PayLaterRow = styled(ListRow)(({ theme }) => ({ padding: theme.spacing(7, layout.card) }))
