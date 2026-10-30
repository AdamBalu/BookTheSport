import { SnackbarProvider } from 'notistack'
import { Fade, GlobalStyles, useMediaQuery } from '@mui/material'

import { AlertIcon, CheckIcon, InfoIcon } from 'src/components/icons/icons'

import { motion, reducedMotionQuery } from './motion'
import { ThemedToast } from './ThemedToast'
import { toastContainer } from './ThemedToast.styles'
import { ToastClose } from './ToastClose'
import { mockupTokens } from './tokens'

import type { ReactNode } from 'react'

const COMPONENTS = {
  default: ThemedToast,
  success: ThemedToast,
  error: ThemedToast,
  warning: ThemedToast,
  info: ThemedToast,
}
const ICONS = { success: <CheckIcon />, error: <AlertIcon />, warning: <AlertIcon />, info: <InfoIcon /> }

// The toast enters through its own CSS animation (reduced-motion aware); the transition only fades it out. The
// container is a child of <body>, not of the app root, which an open dialog hides from assistive technology.
export const ToastProvider = ({ children }: { children: ReactNode }) => {
  const exit = useMediaQuery(reducedMotionQuery, { noSsr: true }) ? motion.exit / 2 : motion.exit
  return (
    <>
      <GlobalStyles styles={toastContainer} />
      <SnackbarProvider
        domRoot={document.body}
        Components={COMPONENTS}
        iconVariant={ICONS}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        maxSnack={mockupTokens.toast.maxStack}
        autoHideDuration={mockupTokens.toast.autoHide}
        TransitionComponent={Fade}
        transitionDuration={{ enter: 0, exit }}
        action={(id) => <ToastClose id={id} />}
      >
        {children}
      </SnackbarProvider>
    </>
  )
}
