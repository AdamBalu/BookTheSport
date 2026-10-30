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
export const IndoorIcon = createOutlineIcon(
  <>
    <path d="M3 11l9-6 9 6" />
    <path d="M5 10v9h14v-9" />
  </>,
  'IndoorIcon',
)
