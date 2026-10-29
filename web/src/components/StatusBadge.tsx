import { styled } from '@mui/material/styles'

import { mockupTokens } from 'src/app/tokens'

type Tone = 'done' | 'pending' | 'neutral'

const { space, type } = mockupTokens

// Mockup .badge: b-checked (done), b-unpaid (pending), b-neutral.
export const StatusBadge = styled('span', { shouldForwardProp: (prop) => prop !== 'tone' })<{ tone: Tone }>(
  ({ theme, tone }) => ({
    display: 'inline-flex',
    alignItems: 'center',
    height: space.badgeHeight,
    padding: theme.spacing(0, 4.5),
    borderRadius: space.badgeHeight / 2,
    fontSize: type.groupLabel.size,
    fontWeight: type.groupLabel.weight,
    whiteSpace: 'nowrap',
    ...{
      done: { backgroundColor: theme.vars.palette.successSoft, color: theme.vars.palette.success.main },
      pending: { backgroundColor: theme.vars.palette.warningTint, color: theme.vars.palette.warning.main },
      neutral: { backgroundColor: theme.vars.palette.background.default, color: theme.vars.palette.text.secondary },
    }[tone],
  }),
)
