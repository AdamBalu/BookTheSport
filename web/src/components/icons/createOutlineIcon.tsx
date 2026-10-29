import { SvgIcon, type SvgIconProps } from '@mui/material'
import { styled } from '@mui/material/styles'

import { mockupTokens } from 'src/app/tokens'

import type { ReactNode } from 'react'

const OUTLINE_STROKE = 1.5

const OutlineSvg = styled(SvgIcon)({
  fontSize: mockupTokens.space.icon,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: OUTLINE_STROKE,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
})

export const createOutlineIcon = (shape: ReactNode, name: string) => {
  const Icon = (props: SvgIconProps) => (
    <OutlineSvg viewBox="0 0 24 24" aria-hidden {...props}>
      {shape}
    </OutlineSvg>
  )
  Icon.displayName = name
  return Icon
}
