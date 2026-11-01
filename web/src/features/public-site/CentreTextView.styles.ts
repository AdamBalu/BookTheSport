import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { Button } from 'src/components/Button'

// Desktop: one reading column centred under the top bar (screen-public-text); the phone uses the full width.
export const ReadingColumn = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  width: '100%',
  minWidth: 0,
  [theme.breakpoints.up('md')]: { maxWidth: mockupTokens.space.readingColumnWidth, margin: '0 auto' },
}))

// The desktop "Zpět na stránku centra"; the phone has the back button in its app bar.
export const BackLink = styled(Button)(({ theme }) => ({
  display: 'none',
  [theme.breakpoints.up('md')]: { display: 'inline-flex', alignSelf: 'flex-start' },
})) as typeof Button

export const Heading = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  overflowWrap: 'anywhere',
}))
