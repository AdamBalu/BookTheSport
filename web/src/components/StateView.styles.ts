import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

const { space } = mockupTokens

export const Page = styled('main')(({ theme }) => ({
  minHeight: '100dvh',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: theme.spacing(layout.section, layout.card),
  backgroundColor: theme.vars.palette.background.default,
}))

// The same page inside a shell: the rest of the shell's main region, below its bars, with nothing to scroll.
export const ShellPage = styled('div')({
  flex: 1,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
})

// The same state as a block among a page's own content.
export const InlinePage = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'center',
  padding: theme.spacing(layout.section * 2, 0),
}))

export const Block = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  textAlign: 'center',
  gap: theme.spacing(6),
  width: '100%',
  maxWidth: space.stateMaxWidthPhone,
  [theme.breakpoints.up('sm')]: { maxWidth: space.stateMaxWidth },
}))

export const Badge = styled('span', { shouldForwardProp: (prop) => prop !== 'tone' })<{ tone: 'accent' | 'warning' }>(
  ({ theme, tone }) => ({
    width: space.stateBadge,
    height: space.stateBadge,
    borderRadius: '50%',
    display: 'grid',
    placeItems: 'center',
    backgroundColor: tone === 'accent' ? theme.vars.palette.accentTint : theme.vars.palette.warningTint,
    color: tone === 'accent' ? theme.vars.palette.accentInk : theme.vars.palette.warning.main,
  }),
)
