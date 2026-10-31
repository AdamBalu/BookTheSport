import { Drawer, IconButton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { DataTable } from 'src/components/DataTable.styles'
import { FLOAT_ROOM } from 'src/components/floatingRoom'
import { TOAST_FLOOR } from 'src/components/toastFloor'

const { space } = mockupTokens

// Bottom right: toasts take the bottom left, and it rides above whatever docks at the bottom (the phone tab bar, the
// court map's window). Where
// the booking summary docks across the bottom, with its action at the right, it waits halfway up the left edge instead.
export const LauncherButton = styled(IconButton)(({ theme }) => ({
  position: 'fixed',
  right: theme.spacing(layout.card),
  bottom: `max(${theme.spacing(layout.card)}, var(${TOAST_FLOOR}, 0px) + ${theme.spacing(layout.gap)}, var(${FLOAT_ROOM}, 0px))`,
  zIndex: theme.zIndex.speedDial,
  width: tokens.space.minTarget,
  height: tokens.space.minTarget,
  color: theme.vars.palette.accentInk,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.popover,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  [`@media (max-width: ${px(mockupTokens.calendar.horizontalFrom - 1)}), (pointer: coarse)`]: {
    right: 'auto',
    left: theme.spacing(layout.gap),
    bottom: '50%',
  },
}))

export const GuideDrawer = styled(Drawer)(({ theme }) => ({
  '& .MuiDrawer-paper': {
    width: '100%',
    maxWidth: mockupTokens.editor.textDialogWidth,
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(layout.section),
    padding: theme.spacing(layout.section),
    backgroundImage: 'none',
  },
}))

export const Article = styled('article')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  '& h3, & h4, & h5, & h6': { marginTop: theme.spacing(layout.gap) },
}))

export const GuideList = styled('ul')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
  margin: 0,
  paddingLeft: theme.spacing(layout.section),
  ...theme.typography.body1,
  '& > li > div': { display: 'flex', flexDirection: 'column', gap: theme.spacing(3) },
  '& > li.task': { listStyle: 'none', display: 'flex', gap: theme.spacing(4) },
}))

export const TaskBox = styled('span')(({ theme }) => ({
  flex: '0 0 auto',
  width: space.checkIcon,
  height: space.checkIcon,
  marginTop: theme.spacing(2),
  marginLeft: theme.spacing(-layout.section + 2),
  borderRadius: space.dotRadius,
  border: `${px(space.ring)} solid ${theme.vars.palette.text.secondary}`,
}))

// Setup keys are long: they wrap in the narrow panel, so each copy button stays in view.
export const GuideTable = styled(DataTable)({ '& td': { whiteSpace: 'normal' } })

export const InlineCode = styled('code')(({ theme }) => ({
  padding: theme.spacing(0, 2),
  borderRadius: space.dotRadius,
  backgroundColor: theme.vars.palette.accentTint,
  fontFamily: 'inherit',
  overflowWrap: 'anywhere',
}))

export const CopyButton = styled(IconButton)(({ theme }) => ({
  width: tokens.space.minTarget,
  height: tokens.space.minTarget,
  marginBlock: theme.spacing(-4),
  color: theme.vars.palette.text.secondary,
}))
