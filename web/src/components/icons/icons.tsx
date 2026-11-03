import { createOutlineIcon } from './createOutlineIcon'

export const CheckIcon = createOutlineIcon(<path d="M5 12.5l4.5 4.5L19 7.5" />, 'CheckIcon')
export const CloseIcon = createOutlineIcon(<path d="M6 6l12 12M18 6L6 18" />, 'CloseIcon')
export const ChevronDownIcon = createOutlineIcon(<path d="M6 9l6 6 6-6" />, 'ChevronDownIcon')
export const ChevronUpIcon = createOutlineIcon(<path d="M6 15l6-6 6 6" />, 'ChevronUpIcon')
export const ChevronLeftIcon = createOutlineIcon(<path d="M15 6l-6 6 6 6" />, 'ChevronLeftIcon')
export const ChevronRightIcon = createOutlineIcon(<path d="M9 6l6 6-6 6" />, 'ChevronRightIcon')
export const ArrowRightIcon = createOutlineIcon(<path d="M5 12h14M13 6l6 6-6 6" />, 'ArrowRightIcon')
export const SearchIcon = createOutlineIcon(
  <>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M20 20l-4-4" />
  </>,
  'SearchIcon',
)
export const BenefitCardIcon = createOutlineIcon(
  <>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="M12 15.5s-3.2-1.9-3.2-4a1.6 1.6 0 0 1 3.2-.5 1.6 1.6 0 0 1 3.2.5c0 2.1-3.2 4-3.2 4z" />
  </>,
  'BenefitCardIcon',
)
export const WalletIcon = createOutlineIcon(
  <>
    <path d="M17 6V5a2 2 0 0 0-2.5-1.9L5 6" />
    <rect x="3" y="6" width="18" height="14" rx="3" />
    <path d="M21 10.5h-3.5a2.5 2.5 0 0 0 0 5H21" />
    <circle cx="17.5" cy="13" r=".6" />
  </>,
  'WalletIcon',
)
export const CalendarIcon = createOutlineIcon(
  <>
    <rect x="4" y="5" width="16" height="16" rx="3" />
    <path d="M8 3v4M16 3v4M4 10h16" />
  </>,
  'CalendarIcon',
)
export const CalendarTodayIcon = createOutlineIcon(
  <>
    <rect x="4" y="5" width="16" height="16" rx="3" />
    <path d="M8 3v4M16 3v4M4 10h16" />
    <circle cx="12" cy="15.5" r="2" fill="currentColor" />
  </>,
  'CalendarTodayIcon',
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
export const UsersIcon = createOutlineIcon(
  <>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M3 19c1.2-3 3.4-4.5 6-4.5s4.8 1.5 6 4.5" />
    <path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.5.6 2.6 1.9 3.2 4.2" />
  </>,
  'UsersIcon',
)
export const SettingsIcon = createOutlineIcon(
  <>
    <circle cx="12" cy="12" r="2.8" />
    <path d="M18.6 10.4l2.3.3v2.6l-2.3.3-.8 1.9 1.4 1.9-1.8 1.8-1.9-1.4-1.9.8-.3 2.3h-2.6l-.3-2.3-1.9-.8-1.9 1.4-1.8-1.8 1.4-1.9-.8-1.9-2.3-.3v-2.6l2.3-.3.8-1.9-1.4-1.9 1.8-1.8 1.9 1.4 1.9-.8.3-2.3h2.6l.3 2.3 1.9.8 1.9-1.4 1.8 1.8-1.4 1.9z" />
  </>,
  'SettingsIcon',
)
export const MailIcon = createOutlineIcon(
  <>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="M4 7l8 6 8-6" />
  </>,
  'MailIcon',
)
export const PhoneIcon = createOutlineIcon(
  <path d="M6 3h3l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2z" />,
  'PhoneIcon',
)
export const DotsIcon = createOutlineIcon(
  <>
    <circle cx="5" cy="12" r="1" />
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
  </>,
  'DotsIcon',
)
export const PaletteIcon = createOutlineIcon(
  <>
    <path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.8 1.8-1.7 0-1.4-1.3-1.6-1.3-3 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.4 17 3 12 3z" />
    <circle cx="7.5" cy="11" r="1" />
    <circle cx="10" cy="7" r="1" />
    <circle cx="15" cy="7" r="1" />
  </>,
  'PaletteIcon',
)
export const GiftIcon = createOutlineIcon(
  <>
    <rect x="3" y="8" width="18" height="5" rx="1.5" />
    <path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6M12 8v13M12 8S10.5 3 8 4s-.5 4 4 4zM12 8s1.5-5 4-4 .5 4-4 4z" />
  </>,
  'GiftIcon',
)
export const CopyIcon = createOutlineIcon(
  <>
    <rect x="9" y="9" width="12" height="12" rx="2" />
    <path d="M15 9V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h4" />
  </>,
  'CopyIcon',
)
export const DownloadIcon = createOutlineIcon(<path d="M12 4v11M7 10l5 5 5-5M5 20h14" />, 'DownloadIcon')
export const BuildingIcon = createOutlineIcon(
  <>
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2" />
  </>,
  'BuildingIcon',
)
export const HistoryIcon = createOutlineIcon(
  <>
    <path d="M4 12a8 8 0 1 0 2.3-5.6L4 8.7" />
    <path d="M4 4v4.7h4.7M12 8v4l3 2" />
  </>,
  'HistoryIcon',
)
export const PlusIcon = createOutlineIcon(<path d="M12 5v14M5 12h14" />, 'PlusIcon')
export const MinusIcon = createOutlineIcon(<path d="M5 12h14" />, 'MinusIcon')
export const HomeIcon = createOutlineIcon(
  <>
    <path d="M4 11l8-6 8 6v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
    <path d="M10 21v-6h4v6" />
  </>,
  'HomeIcon',
)
export const ClockIcon = createOutlineIcon(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </>,
  'ClockIcon',
)
export const CourtIcon = createOutlineIcon(
  <>
    <rect x="2" y="7" width="20" height="10" rx="1.5" />
    <path d="M12 4.5v15M7 7v10M17 7v10" />
    <circle cx="12" cy="4" r=".6" />
    <circle cx="12" cy="20" r=".6" />
  </>,
  'CourtIcon',
)
export const CardIcon = createOutlineIcon(
  <>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="M3 10h18M7 15h4" />
  </>,
  'CardIcon',
)
export const CashIcon = createOutlineIcon(
  <>
    <rect x="3" y="6" width="18" height="12" rx="3" />
    <circle cx="12" cy="12" r="2.5" />
    <path d="M6 9.5v5M18 9.5v5" />
  </>,
  'CashIcon',
)
export const LockIcon = createOutlineIcon(
  <>
    <rect x="5" y="10" width="14" height="10" rx="2.5" />
    <path d="M8 10V7a4 4 0 0 1 8 0v3" />
  </>,
  'LockIcon',
)
export const TagIcon = createOutlineIcon(
  <>
    <path d="M3 12V5a2 2 0 0 1 2-2h7l9 9-9 9z" />
    <circle cx="8" cy="8" r="1.5" />
  </>,
  'TagIcon',
)
export const GridIcon = createOutlineIcon(
  <>
    <rect x="4" y="4" width="7" height="7" rx="2" />
    <rect x="13" y="4" width="7" height="7" rx="2" />
    <rect x="4" y="13" width="7" height="7" rx="2" />
    <rect x="13" y="13" width="7" height="7" rx="2" />
  </>,
  'GridIcon',
)
export const ListIcon = createOutlineIcon(
  <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />,
  'ListIcon',
)
export const MenuIcon = createOutlineIcon(<path d="M4 7h16M4 12h16M4 17h16" />, 'MenuIcon')
export const IndoorIcon = createOutlineIcon(
  <>
    <path d="M3 11l9-6 9 6" />
    <path d="M5 10v9h14v-9" />
  </>,
  'IndoorIcon',
)
export const StudentIcon = createOutlineIcon(
  <>
    <path d="M2 9l10-5 10 5-10 5z" />
    <path d="M6 11v5c2 2 10 2 12 0v-5" />
  </>,
  'StudentIcon',
)
export const BulbIcon = createOutlineIcon(
  <>
    <path d="M9 18h6M10 21h4" />
    <path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" />
  </>,
  'BulbIcon',
)
export const TicketIcon = createOutlineIcon(
  <>
    <path d="M4 8a2 2 0 0 0 2-2h12a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H6a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z" />
    <path d="M14 6v12" strokeDasharray="2 2" />
  </>,
  'TicketIcon',
)
export const BellIcon = createOutlineIcon(
  <>
    <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
    <path d="M10 20a2 2 0 0 0 4 0" />
  </>,
  'BellIcon',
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
export const ConcreteIcon = createOutlineIcon(
  <>
    <rect x="3" y="6" width="18" height="12" rx="3" />
    <path d="M9 6l1.8 3.5-2.3 2.5 2 6M10.8 9.5l4 1.5 1.7 2.5M14.8 11l1.2-2" />
  </>,
  'ConcreteIcon',
)
export const WoodIcon = createOutlineIcon(
  <>
    <rect x="3" y="6" width="18" height="12" rx="3" />
    <path d="M3 10h18M3 14h18M9 6v4M15.5 10v4M7 14v4M17 14v4" />
  </>,
  'WoodIcon',
)
export const GrassIcon = createOutlineIcon(
  <>
    <rect x="3" y="6" width="18" height="12" rx="3" />
    <path d="M7 15.5c0-1.8-.5-3.1-1.3-4.2M7 15.5c.2-1.4.8-2.5 1.7-3.3M12 15.5c0-2.3-.3-4-1.2-5.8M12 15.5c.2-2 .7-3.4 1.8-4.8M17 15.5c0-1.8-.5-3.1-1.3-4.2M17 15.5c.2-1.4.8-2.5 1.7-3.3" />
  </>,
  'GrassIcon',
)
export const SandIcon = createOutlineIcon(
  <>
    <rect x="3" y="6" width="18" height="12" rx="3" />
    <path d="M3 15.5c2.5-3.8 5.5-5 8.5-3 1 .7 2 1.7 3 2.7 2-2 4-2.5 6.5-1.2" />
    <path d="M8 9h.01M13.5 8.7h.01M17.5 10h.01" />
  </>,
  'SandIcon',
)
export const OtherSurfaceIcon = createOutlineIcon(
  <rect x="3" y="6" width="18" height="12" rx="3" />,
  'OtherSurfaceIcon',
)
export const QrIcon = createOutlineIcon(
  <>
    <rect x="4" y="4" width="6" height="6" rx="1.5" />
    <rect x="14" y="4" width="6" height="6" rx="1.5" />
    <rect x="4" y="14" width="6" height="6" rx="1.5" />
    <path d="M14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 18v2" />
  </>,
  'QrIcon',
)
export const ScanIcon = createOutlineIcon(
  <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M7 12h10" />,
  'ScanIcon',
)
export const RulesIcon = createOutlineIcon(
  <>
    <path d="M9 4.5H7.5a2.5 2.5 0 0 0-2.5 2.5v11.5a2.5 2.5 0 0 0 2.5 2.5h9a2.5 2.5 0 0 0 2.5-2.5V7a2.5 2.5 0 0 0-2.5-2.5H15" />
    <rect x="9" y="3" width="6" height="3" rx="1.5" />
    <circle cx="12" cy="14" r="4" />
    <path d="M12 12v2l1.5 1" />
  </>,
  'RulesIcon',
)
export const RefundIcon = createOutlineIcon(
  <>
    <rect x="3" y="10" width="18" height="10" rx="2.5" />
    <circle cx="12" cy="15" r="2" />
    <path d="M5.5 5.5h11M8.5 2.5l-3 3 3 3" />
  </>,
  'RefundIcon',
)
export const BookingsIcon = createOutlineIcon(
  <>
    <rect x="4" y="5" width="16" height="16" rx="3" />
    <path d="M8 3v4M16 3v4M4 10h16M9 15.5l2 2 4-4" />
  </>,
  'BookingsIcon',
)
export const GroupIcon = createOutlineIcon(
  <>
    <rect x="2.5" y="4" width="19" height="16" rx="3" />
    <circle cx="9" cy="10" r="2" />
    <circle cx="15" cy="10" r="2" />
    <path d="M5.5 17c.6-1.7 1.9-2.6 3.5-2.6s2.9.9 3.5 2.6M14.6 14.4h.4c1.6 0 2.9.9 3.5 2.6" />
  </>,
  'GroupIcon',
)
export const MembershipIcon = createOutlineIcon(
  <>
    <circle cx="12" cy="9.5" r="5.5" />
    <circle cx="12" cy="9.5" r="2" />
    <path d="M8.5 13.8L7.5 21l4.5-2.5 4.5 2.5-1-7.2" />
  </>,
  'MembershipIcon',
)
export const ModulesIcon = createOutlineIcon(
  <>
    <rect x="3" y="4.5" width="18" height="6" rx="3" />
    <circle cx="18" cy="7.5" r="1.5" />
    <rect x="3" y="13.5" width="18" height="6" rx="3" />
    <circle cx="6" cy="16.5" r="1.5" />
  </>,
  'ModulesIcon',
)
export const NoteIcon = createOutlineIcon(
  <>
    <path d="M14 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8z" />
    <path d="M20 14h-4a2 2 0 0 0-2 2v4M8 8.5h8M8 12h4" />
  </>,
  'NoteIcon',
)
export const MergeIcon = createOutlineIcon(<path d="M3 6h4l5 6h8M3 18h4l5-6M17 9l3 3-3 3" />, 'MergeIcon')
