import {
  BenefitCardIcon,
  BuildingIcon,
  CalendarIcon,
  CashIcon,
  ClockIcon,
  CourtIcon,
  DownloadIcon,
  EditIcon,
  GroupIcon,
  HistoryIcon,
  LockIcon,
  NoteIcon,
  PaletteIcon,
  RulesIcon,
  ScanIcon,
  SettingsIcon,
  ShieldIcon,
  TagIcon,
  TicketIcon,
  UserIcon,
} from 'src/components/icons/icons'

import type { AuditAction } from 'src/api/model'

type Icon = typeof HistoryIcon

const SUBJECT_ICONS: Partial<Record<string, Icon>> = {
  Activity: CourtIcon,
  AddOn: TagIcon,
  AuditLogExport: DownloadIcon,
  BenefitCoverage: BenefitCardIcon,
  BenefitProvider: BenefitCardIcon,
  Booking: CalendarIcon,
  CancellationPolicy: RulesIcon,
  Centre: BuildingIcon,
  CentrePhoto: PaletteIcon,
  CentreSettings: SettingsIcon,
  CentreSite: PaletteIcon,
  CheckInKiosk: ScanIcon,
  CustomerErasure: LockIcon,
  CustomerExport: DownloadIcon,
  CustomerGroup: GroupIcon,
  CustomerGroupMembership: GroupIcon,
  CustomerNote: NoteIcon,
  CustomerProfile: EditIcon,
  DiscountCode: TagIcon,
  OpeningException: ClockIcon,
  OpeningSchedule: ClockIcon,
  PriceList: TagIcon,
  Pass: TicketIcon,
  Product: TicketIcon,
  ProductSale: TicketIcon,
  Resource: CourtIcon,
  ResourceClosure: ClockIcon,
  StaffMember: UserIcon,
  SupportGrant: ShieldIcon,
}

const ACTION_ICONS: Partial<Record<AuditAction, Icon>> = {
  'Booking.fee_waived': CashIcon,
  'Booking.limit_lifted': LockIcon,
  'View.card_view': UserIcon,
  'View.hover_view': UserIcon,
  'View.booking_view': CalendarIcon,
  'View.entry_view': ScanIcon,
  'View.support_view': ShieldIcon,
  'View.export': DownloadIcon,
  'View.document_download': DownloadIcon,
}

// The action's mark as G-A1 draws it, by the action, else by what it acts on.
export const actionIcon = (action: AuditAction): Icon =>
  ACTION_ICONS[action] ?? SUBJECT_ICONS[action.split('.')[0] ?? ''] ?? HistoryIcon
