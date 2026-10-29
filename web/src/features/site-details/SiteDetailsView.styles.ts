import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space, editor, stripe } = mockupTokens

// Mockup .grid2 with the section gap: the details on the left, photos and texts on the right; stacked below md.
export const DetailsGrid = styled('div')(({ theme }) => ({
  display: 'grid',
  alignItems: 'start',
  gap: theme.spacing(layout.section),
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  [theme.breakpoints.down('md')]: { gridTemplateColumns: 'minmax(0, 1fr)' },
}))

export const CardTitleRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
}))

// Two fields side by side; with `postalCode` the first is the mockup's fixed 132 px postal code beside the town.
export const FieldRow = styled('div', { shouldForwardProp: (prop) => prop !== 'postalCode' })<{ postalCode?: boolean }>(
  ({ theme, postalCode = false }) => ({
    display: 'grid',
    gridTemplateColumns: postalCode ? `${px(editor.postalCodeWidth)} minmax(0, 1fr)` : 'repeat(2, minmax(0, 1fr))',
    gap: theme.spacing(layout.gap),
  }),
)

// Mockup .cu-stripe: the hatched box that stands in for the map until one is drawn.
export const MapPlaceholder = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: theme.spacing(3),
  height: px(editor.mapPlaceholderHeight),
  borderRadius: tokens.space.radius,
  background: `repeating-linear-gradient(135deg, ${theme.vars.palette.stripe} 0 ${px(stripe.width)}, transparent ${px(stripe.width)} ${px(stripe.width * 2)})`,
  boxShadow: `inset 0 0 0 ${px(space.hairline)} ${theme.vars.palette.divider}`,
  color: theme.vars.palette.text.secondary,
  ...theme.typography.caption,
}))

export const MapImage = styled('img')({
  display: 'block',
  width: '100%',
  height: 'auto',
  borderRadius: tokens.space.radius,
})

export const RowText = styled('div')({ flex: 1, minWidth: 0 })
