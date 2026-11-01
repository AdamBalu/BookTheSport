import { styled } from '@mui/material/styles'

import { Loader, type LoaderSize } from './motion/Loader'

const Slot = styled('span')({
  position: 'absolute',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  pointerEvents: 'none',
})

// A busy control's loader, over its label and centred on it (the label keeps the control's size underneath).
export const BusyLoader = ({ size }: { size: LoaderSize }) => (
  <Slot data-busy-loader>
    <Loader size={size} />
  </Slot>
)
