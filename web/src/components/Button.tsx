// eslint-disable-next-line no-restricted-imports -- the one wrapper of the library button, which every other file imports
import { Button as MuiButton, type ButtonProps } from '@mui/material'

import { BusyLoader } from './BusyLoader'
import { useBusyControl } from './useBusyControl'

// The app's button: MUI's, with `loading` as the loader in place of the label instead of MUI's disabled look and its
// indicator. Same width and height, one click only, and nothing shown for an answer that comes quickly.
export const Button = (({ loading = false, disabled = false, onClick, size, children, ...rest }: ButtonProps) => {
  const { showLoader, busyProps } = useBusyControl(Boolean(loading), onClick)
  return (
    <MuiButton size={size} disabled={disabled && !loading && !showLoader} {...rest} {...busyProps}>
      {children}
      {showLoader && <BusyLoader size={size === 'small' ? 'buttonSmall' : 'button'} />}
    </MuiButton>
  )
}) as typeof MuiButton
