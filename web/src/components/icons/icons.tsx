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
