import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

const { checkIn: ck } = mockupTokens

// The icon fills half its round tint, as the 24 px standalone icon does the 48 px .bk-ic.
const ICON_SHARE = 0.5

// Mockup .card .empty: the subject's icon muted on a soft round tint (.bk-ic), the line and its action centred.
// Dense: inside a card section, a drawer or a dialog.
export const EmptyBlock = styled('div', { shouldForwardProp: (prop) => prop !== 'dense' })<{ dense?: boolean }>(
  ({ theme, dense = false }) => ({
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: theme.spacing(layout.gap),
    padding: dense ? theme.spacing(layout.gap, 0) : theme.spacing(14, 8),
    textAlign: 'center',
    '& > svg': {
      flexShrink: 0,
      boxSizing: 'content-box',
      fontSize: ck.stateIcon * ICON_SHARE,
      padding: (ck.stateIcon * (1 - ICON_SHARE)) / 2,
      borderRadius: '50%',
      backgroundColor: theme.vars.palette.accentTint,
      color: theme.vars.palette.text.secondary,
    },
  }),
)
