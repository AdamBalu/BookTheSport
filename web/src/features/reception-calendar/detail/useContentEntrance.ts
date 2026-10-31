import { useState } from 'react'

import { useSettled } from 'src/components/motion/useSettled'

import type { PanelEntrance } from './BookingPanel.styles'

// How content appears, decided once per content, since a changed animation would play again. The panel's first
// booking rises section by section while the panel opens and then drops the animation, so sections shown later (the end
// of move mode) just appear; anything else fades in.
export const useContentEntrance = (rising: boolean): PanelEntrance => {
  const settled = useSettled()
  const [fades] = useState(!rising)
  if (fades) return 'fade'
  return settled ? 'none' : 'rise'
}
