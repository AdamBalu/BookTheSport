import { createContext, type ReactNode } from 'react'

// What an item of the collapsed sidebar shows once grown; the label is what the expanded sidebar shows beside the icon.
export type RailGrowItem = {
  label: ReactNode
  icon: ReactNode
  iconWidth?: number
  to?: string
  onClick?: () => void
  muted?: boolean
}

export type RailGrowApi = {
  enter: (anchor: HTMLElement, item: RailGrowItem) => void
  leave: (towards: EventTarget | null) => void
  focus: (anchor: HTMLElement, item: RailGrowItem) => void
  blur: () => void
}

// Null outside the rail: the expanded sidebar and the phone menu have their words in place.
export const RailGrowContext = createContext<RailGrowApi | null>(null)
