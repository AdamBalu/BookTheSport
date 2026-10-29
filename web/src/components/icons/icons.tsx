import { createOutlineIcon } from './createOutlineIcon'

export const CheckIcon = createOutlineIcon(<path d="M5 12.5l4.5 4.5L19 7.5" />, 'CheckIcon')
export const CloseIcon = createOutlineIcon(<path d="M6 6l12 12M18 6L6 18" />, 'CloseIcon')
export const ChevronDownIcon = createOutlineIcon(<path d="M6 9l6 6 6-6" />, 'ChevronDownIcon')
export const ChevronLeftIcon = createOutlineIcon(<path d="M15 6l-6 6 6 6" />, 'ChevronLeftIcon')
export const ChevronRightIcon = createOutlineIcon(<path d="M9 6l6 6-6 6" />, 'ChevronRightIcon')
export const SearchIcon = createOutlineIcon(
  <>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M20 20l-4-4" />
  </>,
  'SearchIcon',
)
export const CalendarIcon = createOutlineIcon(
  <>
    <rect x="4" y="5" width="16" height="16" rx="3" />
    <path d="M8 3v4M16 3v4M4 10h16" />
  </>,
  'CalendarIcon',
)
export const AlertIcon = createOutlineIcon(
  <>
    <path d="M12 4l9 16H3z" />
    <path d="M12 10v4M12 17h.01" />
  </>,
  'AlertIcon',
)
export const ShieldIcon = createOutlineIcon(<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" />, 'ShieldIcon')
export const UserIcon = createOutlineIcon(
  <>
    <circle cx="12" cy="8" r="4" />
    <path d="M5 20c1.5-3.5 4-5 7-5s5.5 1.5 7 5" />
  </>,
  'UserIcon',
)
export const EditIcon = createOutlineIcon(
  <>
    <path d="M4 20h4L19 9l-4-4L4 16z" />
    <path d="M13 7l4 4" />
  </>,
  'EditIcon',
)
export const LogoutIcon = createOutlineIcon(
  <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h10" />,
  'LogoutIcon',
)
export const SunIcon = createOutlineIcon(
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
  </>,
  'SunIcon',
)
export const MoonIcon = createOutlineIcon(<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />, 'MoonIcon')
export const InfoIcon = createOutlineIcon(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5M12 8h.01" />
  </>,
  'InfoIcon',
)
