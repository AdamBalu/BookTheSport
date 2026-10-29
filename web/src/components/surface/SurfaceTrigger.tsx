import { ButtonBase, type ButtonBaseProps } from '@mui/material'
import { styled } from '@mui/material/styles'

import { pressable } from 'src/app/motion'
import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { ChevronDownIcon } from 'src/components/icons/icons'

import type { ReactNode } from 'react'

const { space } = mockupTokens

const TriggerRoot = styled(ButtonBase)(({ theme }) => ({
  height: space.controlHeight,
  padding: theme.spacing(0, 6, 0, 7),
  borderRadius: space.controlRadius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  gap: theme.spacing(4),
  ...theme.typography.subtitle1,
  color: theme.vars.palette.text.primary,
  whiteSpace: 'nowrap',
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '& .lead': { display: 'inline-flex', color: theme.vars.palette.primary.main },
  '& .chevron': { color: theme.vars.palette.text.secondary, fontSize: space.chevron },
  '&.Mui-focusVisible': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.primary.main}`,
    outlineOffset: px(space.focusRing),
  },
  ...pressable(),
}))

type SurfaceTriggerProps = Omit<ButtonBaseProps, 'children'> & { icon?: ReactNode; text: ReactNode; expanded: boolean }

export const SurfaceTrigger = ({ icon, text, expanded, ...props }: SurfaceTriggerProps) => (
  <TriggerRoot aria-expanded={expanded} {...props}>
    {icon && <span className="lead">{icon}</span>}
    {text}
    <ChevronDownIcon className="chevron" />
  </TriggerRoot>
)
