import { Fade, type FadeProps } from '@mui/material'

// The drawer's transition with reduced motion; the drawer also hands its transition a direction.
export const PanelFade = ({ direction: _direction, ...props }: FadeProps & { direction?: unknown }) => (
  <Fade {...props} />
)
