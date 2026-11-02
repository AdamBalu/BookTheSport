import { formatMoney } from 'src/utils/money'

import type { TFunction } from 'i18next'
import type { AuditChangeDto, AuditLogObjectDto, AuditLogRowDto } from 'src/api/model'

type FormatContext = {
  t: TFunction
  language: string
  currency: string
  // "30. 10. 18:00" on the centre's clock.
  instant: (iso: string) => string
  // "18:00" when the instant falls on `sameDayAs`'s day of the centre's calendar, else the whole instant.
  timeOrInstant: (iso: string, sameDayAs: string | null) => string
  localDate: (date: string) => string
}

const LIST_ITEM = /\.\d+$/
const ID_FIELD = /Ids?$/
const ID_VALUE = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i
const WITH_TIME = /T\d{2}:/
const HUMP = /([a-z\d])([A-Z])/g
const MINOR_SUFFIX = /Minor$/
// An amount of a booking event reads on its own (G-A1 "150 Kč"): the row's action says what it is.
const BARE_AMOUNTS: ReadonlySet<string> = new Set(['feeMinor', 'refundMinor', 'waivedFeeMinor'])
const LONG_VALUE = 60
const ROW_COUNT = 'rowCount'
const PART_SEPARATOR = ' · '

// `rows.0.priceMinor` reads as its last segment; a leaf of a list as the list.
const fieldName = (path: string) => path.replace(LIST_ITEM, '').split('.').at(-1) ?? path

const humanised = (field: string) => {
  const words = field.replace(MINOR_SUFFIX, '').replace(HUMP, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const fieldLabel = (t: TFunction, field: string) => t(`auditLog.field.${field}`, { defaultValue: humanised(field) })

// An id says nothing on a row: the object column names what the row is about.
const isReadable = ({ field, from, to }: AuditChangeDto) =>
  !ID_FIELD.test(fieldName(field)) && !ID_VALUE.test(to ?? from ?? '')

const shortened = (text: string) => (text.length > LONG_VALUE ? `${text.slice(0, LONG_VALUE)}…` : text)

const valueText = (value: string, field: string, kind: AuditChangeDto['kind'], context: FormatContext) => {
  const { t, language, currency } = context
  if (kind === 'money') return formatMoney(Number(value), currency, language)
  if (kind === 'boolean') return t(value === 'true' ? 'auditLog.detail.yes' : 'auditLog.detail.no')
  if (kind === 'date') return WITH_TIME.test(value) ? context.instant(value) : context.localDate(value)
  if (field === 'role') return t(`staff.role.${value}`, { defaultValue: value })
  if (field === 'status') return t(`auditLog.status.${value}`, { defaultValue: value })
  // An import's step; a commit's per file reads "commit:<file>".
  if (field === 'action') return t(`auditLog.importStep.${value.split(':')[0] ?? value}`, { defaultValue: value })
  return shortened(value)
}

const fieldList = (t: TFunction, names: string | null) =>
  (names ?? '')
    .split(', ')
    .map((name) => fieldLabel(t, name).toLocaleLowerCase())
    .join(', ')

const changeText = (change: AuditChangeDto, context: FormatContext) => {
  const { t } = context
  const field = fieldName(change.field)
  if (field === 'changedFields') return t('auditLog.detail.changed', { fields: fieldList(t, change.to) })
  if (field === 'filledFields') return t('auditLog.detail.filled', { fields: fieldList(t, change.to) })
  if (field === ROW_COUNT) return t('auditLog.detail.rows', { count: Number(change.to) })
  const text = (value: string | null) =>
    value === null ? t('auditLog.detail.none') : valueText(value, field, change.kind, context)
  if (change.from === null && BARE_AMOUNTS.has(field)) return text(change.to)
  const label = fieldLabel(t, field)
  return change.from === null
    ? t('auditLog.detail.value', { label, value: text(change.to) })
    : t('auditLog.detail.change', { label, from: text(change.from), to: text(change.to) })
}

// G-A1 "Kurt 4 → Kurt 2, 18:00": where and when a move went, as one change. Either part may be missing.
const moveText = (place: AuditChangeDto | undefined, time: AuditChangeDto | undefined, context: FormatContext) => {
  const { t, timeOrInstant, instant } = context
  const at = time?.to ? timeOrInstant(time.to, time.from) : null
  const none = t('auditLog.detail.none')
  if (!place) return t('auditLog.detail.move', { from: time?.from ? instant(time.from) : none, to: at ?? none })
  const way = { from: place.from ?? none, to: place.to ?? none }
  return at === null ? t('auditLog.detail.move', way) : t('auditLog.detail.moveAt', { ...way, at })
}

const withMore = (text: string, more: number, t: TFunction) =>
  more > 0 ? t('auditLog.detail.moreChanges', { text, count: more }) : text

// G-A1 "CSV · skupina Studenti · 612 řádků"; the group only when the export was limited to one.
const customerExportText = (changes: readonly AuditChangeDto[], t: TFunction) => {
  const valueOf = (field: string) => changes.find((change) => change.field === field)?.to
  const format = valueOf('format')
  const group = valueOf('group')
  const rows = valueOf(ROW_COUNT)
  return [
    format?.toUpperCase(),
    group && t('auditLog.detail.group', { name: group }),
    rows && t('auditLog.detail.rows', { count: Number(rows) }),
  ]
    .filter(Boolean)
    .join(PART_SEPARATOR)
}

// The sub-line under an action: its first change and how many more (G-A1), the way a move went, or nothing. A file's
// number of rows says more than its dates, so it leads.
export const rowDetail = (row: AuditLogRowDto, context: FormatContext) => {
  const { t } = context
  if (row.action === 'View.support_view') return t('auditLog.detail.supportAccess')
  if (row.action === 'CustomerExport.created') return customerExportText(row.changes, t)
  const readable = row.changes.filter(isReadable)
  if (row.action === 'Booking.moved') {
    const place = readable.find((change) => change.field === 'resource')
    const time = readable.find((change) => change.field === 'startsAt')
    const rest = readable.length - [place, time].filter(Boolean).length + row.moreChanges
    if (place || time) return withMore(moveText(place, time, context), rest, t)
  }
  const first = readable.find((change) => change.field === ROW_COUNT) ?? readable[0]
  return first ? withMore(changeText(first, context), readable.length - 1 + row.moreChanges, t) : null
}

export type ObjectText = { text: string; muted: boolean }

// Fully named where the api names it; nothing of its own means the row's action says what it is (T2's notes).
export const objectText = ({ action, object }: Pick<AuditLogRowDto, 'action' | 'object'>, t: TFunction): ObjectText => {
  const { deleted, label, type }: AuditLogObjectDto = object
  if (deleted) return { text: t('auditLog.object.deleted'), muted: true }
  if (type === 'booking')
    return {
      text: label === null ? t('auditLog.object.bookingOnly') : t('auditLog.object.booking', { name: label }),
      muted: false,
    }
  if (label !== null) return { text: label, muted: false }
  // Invited, not activated: no name yet (ADR-0023), and the log shows no e-mail (design §2.3).
  if (type === 'staff') return { text: t('auditLog.object.invitedStaff'), muted: false }
  if (type === 'customer') return { text: t('auditLog.object.anonymised'), muted: true }
  if (action === 'CustomerExport.created') return { text: t('auditLog.object.customers'), muted: false }
  return { text: t('auditLog.detail.none'), muted: true }
}

export const actorText = ({ kind, name }: AuditLogRowDto['actor'], t: TFunction) => {
  if (kind !== 'staff') return t(`auditLog.actor.${kind}`)
  return name ?? t('auditLog.actor.deleted')
}
