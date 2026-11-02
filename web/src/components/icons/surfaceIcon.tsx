import { CarpetIcon, ClayIcon, ConcreteIcon, GrassIcon, HardIcon, OtherSurfaceIcon, SandIcon, WoodIcon } from './icons'

import type { ReactNode } from 'react'
import type { CourtSurface } from 'src/api/model'

export const SURFACE_ICON: Record<CourtSurface, ReactNode> = {
  clay: <ClayIcon />,
  carpet: <CarpetIcon />,
  hard: <HardIcon />,
  concrete: <ConcreteIcon />,
  wood: <WoodIcon />,
  artificial_grass: <GrassIcon />,
  sand: <SandIcon />,
  other: <OtherSurfaceIcon />,
}
