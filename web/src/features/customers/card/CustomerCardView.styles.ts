import { Card, Skeleton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { SecondaryButton } from 'src/components/AppDialog.styles'
import { Avatar } from 'src/components/Avatar'
import { Button } from 'src/components/Button'
import { SEGMENTED_TRACK_CLASS } from 'src/components/SegmentedControl.styles'
import { StackCard } from 'src/components/StackCard'

const { customerCard: card, space } = mockupTokens

// Mockup .cols: the wide left column and the 360 px right one; on a tablet they stack, the left first (G-C3).
export const Columns = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `minmax(0, 1fr) ${px(card.sideColumn)}`,
  gap: theme.spacing(layout.section),
  alignItems: 'start',
  [theme.breakpoints.down('md')]: { gridTemplateColumns: 'minmax(0, 1fr)' },
}))

// Mockup .card.stack-s of the header: the identity row, then the action row a section below.
export const HeaderCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
}))

export const HeaderRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
}))

export const ActionBone = styled(Skeleton)({ width: px(card.skeletonAction), height: tokens.space.minTarget })

export const ActionRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

// The header's 56 px avatar with 18 px initials.
export const CardAvatar = styled(Avatar)({
  width: card.avatar,
  height: card.avatar,
  fontSize: card.avatarText,
})

export const Identity = styled('div')(({ theme }) => ({
  flex: 1,
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
  '& h1': { overflowWrap: 'anywhere' },
}))

// Mockup .row.wrap.cap with 16 px gaps: phone, e-mail, number and the account line, each led by its icon.
export const ContactLine = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(3, 8),
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  '& > span': { display: 'inline-flex', alignItems: 'center', gap: theme.spacing(3), minWidth: 0 },
  '& svg': { flexShrink: 0, fontSize: space.icon },
  '& .tnum': { fontVariantNumeric: 'tabular-nums' },
}))

export const Badges = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(3),
  '& svg': { fontSize: card.badgeIcon },
}))

// Mockup .stack: a block's label (with its action) above its list or card.
export const Block = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// `bare`: a head that can never show its action (mockup .stack > .lbl) reserves no target height for it.
export const BlockHead = styled('div', { shouldForwardProp: (prop) => prop !== 'bare' })<{ bare?: boolean }>(
  ({ theme, bare = false }) => ({
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing(layout.gap),
    minHeight: bare ? undefined : tokens.space.minTarget,
  }),
)

// Mockup .btn.text.sm aligned to the block's start (Historie rezervací, Zobrazit …).
export const StartTextButton = styled(Button)({ alignSelf: 'flex-start' })

// Mockup .list .item: icon or time, the text, then its badge or menu; `top` aligns a multi-line row to its first line.
export const Item = styled('div', { shouldForwardProp: (prop) => prop !== 'top' })<{ top?: boolean }>(
  ({ theme, top = false }) => ({
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: top ? 'flex-start' : 'center',
    gap: theme.spacing(6),
    minHeight: space.listItemHeight,
    padding: theme.spacing(7, layout.card),
    '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
  }),
)

export const ItemText = styled('div')({ flex: '1 1 120px', minWidth: 120 })

export const TimeCell = styled('div', { shouldForwardProp: (prop) => prop !== 'wide' })<{ wide?: boolean }>(
  ({ wide = false }) => ({
    flex: '0 0 auto',
    width: wide ? card.historyTimeColumn : card.timeColumn,
    fontVariantNumeric: 'tabular-nums',
  }),
)

// A row's ⋯ pulled into the item's corner (mockup margin:-10px -10px 0 0).
export const CornerMenu = styled('div')(({ theme }) => ({ margin: theme.spacing(-5, -5, 0, 0) }))

// Mockup .card.flat: a canvas block without a shadow (a duplicate, a note, the pay-later line).
export const FlatCard = styled('div', { shouldForwardProp: (prop) => prop !== 'top' })<{ top?: boolean }>(
  ({ theme, top = false }) => ({
    display: 'flex',
    alignItems: top ? 'flex-start' : 'center',
    gap: theme.spacing(layout.gap),
    padding: theme.spacing(layout.card),
    borderRadius: tokens.space.radius,
    backgroundColor: theme.vars.palette.background.default,
    '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
  }),
)

export const FlatStack = styled(FlatCard)({ flexDirection: 'column', alignItems: 'stretch' })

export const Grow = styled('div')(({ theme }) => ({
  flex: 1,
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  overflowWrap: 'anywhere',
}))

export const Between = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
}))

// Mockup .card on --warning-tint without a shadow: the unpaid block (BKG-13).
export const DebtSurface = styled(StackCard)(({ theme }) => ({
  backgroundColor: theme.vars.palette.warningTint,
  boxShadow: 'none',
  '& .alert': { flexShrink: 0, color: theme.vars.palette.warning.main },
})) as typeof Card

// A staff note as typed: its line breaks kept.
export const NoteText = styled(Typography)({ whiteSpace: 'pre-line' })

// Mockup .card .btn.secondary as a link (the not-found state's "Seznam zákazníků").
export const CardLinkButton = SecondaryButton as typeof Button

// Mockup .cu-alert: the blocked banner on the danger tint, its lock in the danger colour.
export const BlockedBanner = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(6),
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.dangerTint,
  color: theme.vars.palette.text.primary,
  '& > svg': { flexShrink: 0, color: theme.vars.palette.error.main },
}))

// The ⋯ menu entry of a removal (mockup .item.tap in var(--danger)).
export const DangerItem = styled('span')(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.spacing(6),
  color: theme.vars.palette.error.main,
}))

// Mockup "margin:4px 0 -6px -12px": "Ověřit: {group}" under a group row's caption, its text on the caption's edge.
export const InlineTextButton = styled(Button)(({ theme }) => ({
  alignSelf: 'flex-start',
  margin: theme.spacing(2, 0, -3, -6),
}))

// Mockup .row: an icon, the growing label and its figure on one line.
export const IconRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
  '& > .grow': { flex: 1, minWidth: 0 },
  '& .tnum': { fontVariantNumeric: 'tabular-nums' },
}))

// Mockup .cap "margin-top:-6px": a caption drawn close under the field above it.
export const FieldNote = styled(Typography)(({ theme }) => ({ display: 'block', marginTop: theme.spacing(-3) }))

// Mockup .bk-sk.line: a preview's lines while it loads.
export const SkeletonLines = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(4),
}))

// Mockup .dialog without a form: the title row and the content a section apart.
export const DialogBody = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  padding: theme.spacing(12),
  [`& > .${SEGMENTED_TRACK_CLASS}`]: { alignSelf: 'flex-start' },
  '& > .more': { alignSelf: 'center' },
}))

export const DialogTitle = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  minWidth: 0,
}))
