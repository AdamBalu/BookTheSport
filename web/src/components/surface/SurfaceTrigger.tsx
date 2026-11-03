import { ButtonBase, type ButtonBaseProps } from '@mui/material'
import { styled } from '@mui/material/styles'

import { pressableField } from 'src/app/motion'
import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { ChevronDownIcon } from 'src/components/icons/icons'

import type { ReactNode } from 'react'

const { space } = mockupTokens

const TriggerRoot = styled(ButtonBase, {
  shouldForwardProp: (prop) => prop !== 'field' && prop !== 'onSurface' && prop !== 'large',
})<{ field: boolean; onSurface: boolean; large: boolean }>(({ theme, field, onSurface, large }) => ({
  // As wide as its text whatever the parent (owner's call, though the mockup's .main stretches its .select-btn); a
  // value too long for the parent truncates.
  width: 'fit-content',
  maxWidth: '100%',
  height: space.controlHeight,
  padding: theme.spacing(0, 6, 0, 7),
  borderRadius: space.controlRadius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  gap: theme.spacing(4),
  ...theme.typography.subtitle1,
  color: theme.vars.palette.text.primary,
  whiteSpace: 'nowrap',
  '&:hover, &:active': { backgroundColor: theme.vars.palette.accentTint },
  '& .lead': { display: 'inline-flex', flexShrink: 0, color: theme.vars.palette.accentInk },
  '& .text': { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' },
  '& .chevron': { flexShrink: 0, color: theme.vars.palette.text.secondary, fontSize: space.chevron },
  '& .end': { display: 'inline-flex', flexShrink: 0, color: theme.vars.palette.text.secondary },
  '&.Mui-focusVisible': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
    outlineOffset: px(space.focusRing),
  },
  ...pressableField(),
  // Mockup .bk-off: nothing to choose from yet.
  '&.Mui-disabled': { opacity: space.disabledOpacity },
  // Mockup .input.gd-err: a value that cannot stand.
  '&[aria-invalid="true"]': { boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.error.main}` },
  // Mockup .ad-sel: a full-width input-sized field, the value left (after its icon, mockup .select-btn) and the
  // chevron at the end; its icon is muted like every field's (mockup .input-wrap .ti).
  ...(field && {
    '& .lead': { display: 'inline-flex', flexShrink: 0, color: theme.vars.palette.text.secondary },
    width: '100%',
    height: tokens.space.buttonHeight,
    padding: theme.spacing(0, 8),
    borderRadius: tokens.space.radius,
    justifyContent: 'flex-start',
    '& .chevron, & .end': { marginLeft: 'auto' },
    ...theme.typography.body1,
    [theme.breakpoints.up('xl')]: { maxWidth: space.fieldMaxWidth },
  }),
  // Mockup .select-btn.big: the page's title as the page's main choice.
  ...(large && {
    height: space.largeTriggerHeight,
    padding: theme.spacing(0, 7, 0, 8),
    borderRadius: tokens.space.radius,
    gap: theme.spacing(5),
    ...theme.typography.h1,
    '& .lead svg, & .chevron': { fontSize: space.largeTriggerIcon },
  }),
  // Mockup .dialog .input: on a white surface the field takes the canvas fill.
  ...(onSurface && { backgroundColor: theme.vars.palette.background.default, boxShadow: 'none' }),
}))

type SurfaceTriggerProps = Omit<ButtonBaseProps, 'children'> & {
  icon?: ReactNode
  endIcon?: ReactNode
  text: ReactNode
  expanded: boolean
  field?: boolean
  onSurface?: boolean
  large?: boolean
}

export const SurfaceTrigger = ({
  icon,
  endIcon,
  text,
  expanded,
  field = false,
  onSurface = false,
  large = false,
  ...props
}: SurfaceTriggerProps) => (
  <TriggerRoot aria-expanded={expanded} field={field} onSurface={onSurface} large={large} {...props}>
    {icon && <span className="lead">{icon}</span>}
    <span className="text">{text}</span>
    {endIcon ? <span className="end">{endIcon}</span> : <ChevronDownIcon className="chevron" />}
  </TriggerRoot>
)
