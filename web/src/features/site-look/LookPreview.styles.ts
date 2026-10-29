import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space, type, shadow } = mockupTokens

export const CardHeading = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
}))

// Side by side as in the mockup; on a phone they stack, so each mini phone keeps its 264 px width.
export const Phones = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.down('sm')]: { flexDirection: 'column', alignItems: 'center', gap: theme.spacing(layout.section) },
}))

export const PhoneColumn = styled('div')(({ theme }) => ({
  position: 'relative',
  flex: '1 1 0',
  minWidth: 0,
  width: '100%',
  maxWidth: space.previewPhoneMaxWidth,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
}))

export const SchemeLabel = styled('p')(({ theme }) => ({
  margin: 0,
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(3),
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  '& svg': { fontSize: space.attributeIcon },
}))

// Mockup .phone.ad-mini, styled from the scoped preview theme: its variables live on this node.
export const Phone = styled('div')(({ theme }) => ({
  width: '100%',
  maxWidth: space.previewPhoneMaxWidth,
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  borderRadius: space.previewPhoneRadius,
  border: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
  boxShadow: shadow.phone,
  backgroundColor: theme.vars.palette.background.default,
  color: theme.vars.palette.text.primary,
  fontFamily: theme.typography.fontFamily,
}))

export const StatusBar = styled('div')(({ theme }) => ({
  height: space.previewStatusBar,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: theme.spacing(0, 12),
  fontSize: type.groupLabel.size,
  fontWeight: type.groupLabel.weight,
}))

export const PhoneContent = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(7),
  padding: theme.spacing(2, layout.card, 9),
}))

export const Chips = styled('div')(({ theme }) => ({
  display: 'flex',
  gap: theme.spacing(layout.gap),
  overflow: 'hidden',
}))

// Mockup .chip with a day number; the first one is the selected day.
export const DateChip = styled('span')(({ theme }) => ({
  flex: `0 0 ${px(space.dateChipWidth)}`,
  minHeight: tokens.space.minTarget,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  padding: theme.spacing(5, 2),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  fontSize: tokens.type.caption.size,
  color: theme.vars.palette.text.secondary,
  '& b': {
    display: 'block',
    fontSize: type.chipDay.size,
    fontWeight: type.chipDay.weight,
    color: theme.vars.palette.text.primary,
  },
  '&.on': { backgroundColor: theme.vars.palette.primary.main, color: theme.vars.palette.primary.contrastText },
  '&.on b': { color: theme.vars.palette.primary.contrastText },
}))

export const SlotCard = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
}))

export const Between = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
}))

export const Price = styled('span')({
  fontSize: tokens.type.label.size,
  fontWeight: tokens.type.label.weight,
  fontVariantNumeric: 'tabular-nums',
})

// The phones are inert pictures; this sentence tells a screen reader what they show.
export const PhoneDescription = styled('p')({
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
})
