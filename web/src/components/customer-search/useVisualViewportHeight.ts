import { useSyncExternalStore } from 'react'

const subscribe = (onChange: () => void) => {
  window.visualViewport?.addEventListener('resize', onChange)
  return () => {
    window.visualViewport?.removeEventListener('resize', onChange)
  }
}

// The visible height: an on-screen keyboard shrinks only the visual viewport, never `dvh`.
export const useVisualViewportHeight = () => useSyncExternalStore(subscribe, () => window.visualViewport?.height)
