import { styled } from '@mui/material/styles'

import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

type Tone = 'done' | 'pending' | 'neutral' | 'danger' | 'accent' | 'secondary' | 'benefit'

const { space, type } = mockupTokens

// Mockup .badge: b-checked (done), b-unpaid (pending), b-neutral, b-noshow (danger), b-paid (accent), b-benefit.
export const StatusBadge = styled('span', { shouldForwardProp: (prop) => prop !== 'tone' })<{ tone: Tone }>(
  ({ theme, tone }) => ({
    display: 'inline-flex',
    alignItems: 'center',
    gap: theme.spacing(2),
    height: space.badgeHeight,
    padding: theme.spacing(0, 4.5),
    borderRadius: space.badgeHeight / 2,
    fontSize: type.groupLabel.size,
    fontWeight: type.groupLabel.weight,
    whiteSpace: 'nowrap',
    '& svg': { fontSize: space.checkIcon },
    ...{
      done: { backgroundColor: theme.vars.palette.successSoft, color: theme.vars.palette.success.main },
      pending: { backgroundColor: theme.vars.palette.warningTint, color: theme.vars.palette.warning.main },
      neutral: { backgroundColor: theme.vars.palette.background.default, color: theme.vars.palette.text.secondary },
      danger: { backgroundColor: theme.vars.palette.dangerTint, color: theme.vars.palette.error.main },
      accent: { backgroundColor: theme.vars.palette.accentTint, color: theme.vars.palette.accentStrong },
      secondary: {
        backgroundColor: theme.vars.palette.secondary.main,
        color: theme.vars.palette.secondary.contrastText,
      },
      benefit: {
        backgroundColor: theme.vars.palette.background.paper,
        color: theme.vars.palette.accentStrong,
        boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.primary.main}`,
      },
    }[tone],
  }),
)
