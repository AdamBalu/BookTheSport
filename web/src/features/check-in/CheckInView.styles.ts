import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { checkIn: ck } = mockupTokens

export const Page = styled('div')(({ theme }) => ({
  minHeight: '100dvh',
  display: 'flex',
  flexDirection: 'column',
  backgroundColor: theme.vars.palette.background.default,
}))

// Mockup .appbar: the screen's own bar instead of the staff sidebar.
export const AppBar = styled('header')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minHeight: mockupTokens.space.appBarHeight,
  padding: theme.spacing(1, layout.card),
  [theme.breakpoints.up(ck.twoColumns)]: { padding: `${theme.spacing(6)} ${px(ck.pageGutter)}` },
  [theme.breakpoints.up(ck.threeColumns)]: { padding: `${theme.spacing(6)} ${px(ck.pageGutterWide)}` },
}))

export const Title = styled('h1')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(5),
  margin: 0,
  ...theme.typography.body1,
  fontWeight: tokens.type.cardTitle.weight,
}))

export const ScreenName = styled('span')({ whiteSpace: 'nowrap' })

export const Grow = styled('span')({ flex: 1 })

// Below 768 px one column with the result in a sheet; then the result beside the scanner and the list; from 1100 px the
// scanner, the list and the result side by side (G-K10, G-K13).
export const Columns = styled('main')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gridTemplateAreas: '"scan" "list"',
  rowGap: theme.spacing(layout.gap),
  alignItems: 'start',
  padding: theme.spacing(0, layout.card, layout.section),
  [theme.breakpoints.up(ck.twoColumns)]: {
    gridTemplateColumns: `minmax(0, 1fr) ${px(ck.resultColumn)}`,
    gridTemplateAreas: '"scan result" "list result"',
    gridTemplateRows: 'auto 1fr',
    columnGap: theme.spacing(layout.section),
    padding: `0 ${px(ck.pageGutter)} ${px(ck.pageGutter)}`,
  },
  [theme.breakpoints.up(ck.threeColumns)]: {
    gridTemplateColumns: `${px(ck.resultColumn)} minmax(0, 1fr) ${px(ck.resultColumn)}`,
    gridTemplateAreas: '"scan list result"',
    gridTemplateRows: 'auto',
    padding: `0 ${px(ck.pageGutterWide)} ${px(ck.pageEnd)}`,
  },
}))

export const ScanColumn = styled('div')(({ theme }) => ({
  gridArea: 'scan',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

export const ListColumn = styled('div')(({ theme }) => ({
  gridArea: 'list',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// A scan can come with the list scrolled, so the result stays in view.
export const ResultColumn = styled('div')(({ theme }) => ({
  gridArea: 'result',
  minWidth: 0,
  position: 'sticky',
  top: theme.spacing(layout.gap),
}))

// A list row's time, at its drawn width.
export const TimeColumn = styled('span')(({ theme }) => ({
  ...theme.typography.subtitle1,
  width: ck.timeColumn,
  flex: '0 0 auto',
}))

// Mockup .tablet's off state: the whole screen says so (G-K11).
export const OffArea = styled('main')(({ theme }) => ({
  flex: 1,
  display: 'flex',
  padding: theme.spacing(0, layout.section, layout.section),
  '& > *': { flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' },
}))

export const OffBody = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: theme.spacing(5),
  textAlign: 'center',
}))

// The grabber's 44 px target around its drawn bar; the page does not scroll while it is dragged.
export const GrabberArea = styled('div')(({ theme }) => ({
  flex: '0 0 auto',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  height: tokens.space.minTarget,
  margin: theme.spacing(-layout.section, 0, -5),
  touchAction: 'none',
  cursor: 'grab',
}))
