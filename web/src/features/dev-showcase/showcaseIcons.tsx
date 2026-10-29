import { createOutlineIcon } from 'src/components/icons/createOutlineIcon'

export const CourtIcon = createOutlineIcon(
  <>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M12 5v14M3 12h18" />
  </>,
  'CourtIcon',
)
export const SunIcon = createOutlineIcon(
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
  </>,
  'SunIcon',
)
export const ClayIcon = createOutlineIcon(
  <>
    <rect x="3" y="6" width="18" height="12" rx="3" />
    <circle cx="8" cy="10.5" r=".8" />
    <circle cx="12" cy="13.5" r=".8" />
    <circle cx="16" cy="10.5" r=".8" />
    <circle cx="9.5" cy="14.5" r=".8" />
    <circle cx="15" cy="14.5" r=".8" />
  </>,
  'ClayIcon',
)
export const CarpetIcon = createOutlineIcon(
  <>
    <rect x="3" y="6" width="18" height="12" rx="3" />
    <path d="M6 10c1.5-1 3-1 4.5 0s3 1 4.5 0 3-1 3 0M6 14c1.5-1 3-1 4.5 0s3 1 4.5 0 3-1 3 0" />
  </>,
  'CarpetIcon',
)
export const HardIcon = createOutlineIcon(
  <>
    <rect x="3" y="6" width="18" height="12" rx="3" />
    <path d="M3 12h18M9 6v12M15 6v12" />
  </>,
  'HardIcon',
)
export const IndoorIcon = createOutlineIcon(
  <>
    <path d="M3 11l9-6 9 6" />
    <path d="M5 10v9h14v-9" />
  </>,
  'IndoorIcon',
)
