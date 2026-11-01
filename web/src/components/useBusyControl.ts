import { motion } from 'src/app/motion'

import { useLoaderVisibility } from './useLoaderVisibility'

import type { MouseEvent, MouseEventHandler } from 'react'

const swallow = (event: MouseEvent) => {
  event.preventDefault()
  event.stopPropagation()
}

// A control waiting on the server: blocked from the first moment, so a second click does nothing, while its loader shows
// only past buttonLoaderDelay and stays loaderMin, so a quick answer never flashes it (the theme's MuiButtonBase hides
// the label under [data-busy]). It is never disabled: it keeps its look and its keyboard focus.
export const useBusyControl = <Element>(busy: boolean, onClick?: MouseEventHandler<Element>) => {
  const { showLoader } = useLoaderVisibility(busy, { delay: motion.buttonLoaderDelay })
  return {
    showLoader,
    busyProps: {
      'aria-busy': busy ? true : undefined,
      'data-busy': showLoader ? '' : undefined,
      onClick: busy ? swallow : onClick,
    },
  }
}
