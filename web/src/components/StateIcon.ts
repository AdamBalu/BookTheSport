import { styled } from '@mui/material/styles'

import { mockupTokens } from 'src/app/tokens'

const { checkIn: ck } = mockupTokens

// Mockup .bk-ic: the round icon of an empty or refused state, tinted or in the warning colours.
export const StateIcon = styled('span', { shouldForwardProp: (prop) => prop !== 'warn' })<{ warn?: boolean }>(
  ({ theme, warn = false }) => ({
    flex: '0 0 auto',
    width: ck.stateIcon,
    height: ck.stateIcon,
    borderRadius: '50%',
    display: 'grid',
    placeItems: 'center',
    backgroundColor: warn ? theme.vars.palette.warningTint : theme.vars.palette.accentTint,
    color: warn ? theme.vars.palette.warning.main : theme.vars.palette.accentStrong,
  }),
)
