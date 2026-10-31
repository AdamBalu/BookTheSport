import { delay, http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type { AuditLogActorDto, AuditLogRowDto, AuditLogRowPage } from 'src/api/model'

const API_URL = 'http://localhost/api/audit-log'

// The specs freeze the clock here: Saturday 31. 10. 2026, 11:00 in Prague.
export const AUDIT_NOW = '2026-10-31T10:00:00Z'

const CUSTOMER_ID = 'c0000000-0000-4000-8000-000000000317'

const row = (id: string, fields: Partial<AuditLogRowDto>): AuditLogRowDto => ({
  id,
  at: '2026-10-30T18:03:00Z',
  category: 'settings',
  action: 'PriceList.changed',
  actor: { kind: 'staff', name: 'Martin S.' },
  object: { type: 'other', id: '1', label: null, deleted: false, customerId: null },
  changes: [],
  moreChanges: 0,
  ...fields,
})

const customerObject = (name: string | null) => ({
  type: 'customer' as const,
  id: CUSTOMER_ID,
  label: name,
  deleted: false,
  customerId: CUSTOMER_ID,
})

const bookingObject = (name: string) => ({
  type: 'booking' as const,
  id: 'b0000000-0000-4000-8000-000000000001',
  label: name,
  deleted: false,
  customerId: CUSTOMER_ID,
})

// The rows G-A1 draws.
export const priceRow = row('audit:1', {
  object: { type: 'price_list', id: '2', label: 'Squash · Zima 2026/27', deleted: false, customerId: null },
  changes: [
    { field: 'rows.0.priceMinor', kind: 'money', from: '30000', to: '35000' },
    { field: 'rows.1.priceMinor', kind: 'money', from: '30000', to: '35000' },
    { field: 'rows.2.priceMinor', kind: 'money', from: '30000', to: '35000' },
    { field: 'rows.3.priceMinor', kind: 'money', from: '30000', to: '35000' },
  ],
})
const cardViewRow = row('view:1', {
  at: '2026-10-30T17:04:00Z',
  category: 'customers',
  action: 'View.card_view',
  actor: { kind: 'staff', name: 'Petra K.' },
  object: customerObject('Jana Nováková'),
})
const moveRow = row('event:1', {
  at: '2026-10-30T17:02:00Z',
  category: 'bookings',
  action: 'Booking.moved',
  actor: { kind: 'staff', name: 'Petra K.' },
  object: bookingObject('Jana Nováková'),
  changes: [
    { field: 'resource', kind: 'text', from: 'Kurt 4', to: 'Kurt 2' },
    { field: 'startsAt', kind: 'date', from: '2026-11-02T16:00:00Z', to: '2026-11-02T17:00:00Z' },
  ],
})
const contactRow = row('audit:2', {
  at: '2026-10-30T16:41:00Z',
  category: 'customers',
  action: 'CustomerProfile.changed',
  actor: { kind: 'staff', name: 'Petra K.' },
  object: customerObject('Jana Nováková'),
  changes: [{ field: 'changedFields', kind: 'text', from: null, to: 'phone' }],
})
const supportRow = row('view:2', {
  at: '2026-10-30T10:37:00Z',
  category: 'customers',
  action: 'View.support_view',
  actor: { kind: 'platform_admin', name: null },
  object: customerObject('Tomáš Dvořák'),
})
export const waiverRow = row('event:2', {
  at: '2026-10-29T15:50:00Z',
  category: 'money',
  action: 'Booking.fee_waived',
  object: bookingObject('Ondřej Beneš'),
  changes: [{ field: 'waivedFeeMinor', kind: 'money', from: null, to: '15000' }],
})
export const roleRow = row('audit:3', {
  at: '2026-10-28T19:15:00Z',
  action: 'StaffMember.changed',
  object: { type: 'staff', id: '3', label: 'Lenka D.', deleted: false, customerId: null },
  changes: [{ field: 'role', kind: 'text', from: 'reception', to: 'centre_admin' }],
})
const deletedRow = row('audit:4', {
  at: '2026-10-28T13:22:00Z',
  category: 'customers',
  action: 'CustomerNote.deleted',
  actor: { kind: 'staff', name: 'Jakub Bývalý' },
  object: { type: 'other', id: '4', label: null, deleted: true, customerId: CUSTOMER_ID },
})
const goneActorRow = row('event:3', {
  at: '2026-10-27T09:05:00Z',
  category: 'bookings',
  action: 'Booking.cancelled',
  actor: { kind: 'staff', name: null },
  object: bookingObject('Eva Horáková'),
})
const anonymisedRow = row('audit:5', {
  at: '2026-10-26T07:41:00Z',
  category: 'customers',
  action: 'CustomerErasure.created',
  object: customerObject(null),
})
export const settingsRow = row('audit:6', {
  at: '2026-10-25T07:41:00Z',
  action: 'CentreSettings.changed',
  changes: [
    { field: 'holdMinutes', kind: 'text', from: '10', to: '15' },
    { field: 'someNewField', kind: 'boolean', from: 'false', to: 'true' },
  ],
})

export const drawnRows = [
  priceRow,
  cardViewRow,
  moveRow,
  contactRow,
  supportRow,
  waiverRow,
  roleRow,
  deletedRow,
  goneActorRow,
  anonymisedRow,
]

const auditActors: AuditLogActorDto[] = [
  { accountId: 'a0000000-0000-4000-8000-000000000001', name: 'Lenka D.', deactivated: false },
  { accountId: 'a0000000-0000-4000-8000-000000000002', name: 'Martin S.', deactivated: false },
  { accountId: 'a0000000-0000-4000-8000-000000000003', name: 'Jakub Bývalý', deactivated: true },
  { accountId: 'a0000000-0000-4000-8000-000000000004', name: null, deactivated: true },
]

const page = (data: AuditLogRowDto[], total: number, pageNumber: number, pageSize: number): AuditLogRowPage => ({
  data,
  total,
  pageNumber,
  pageSize,
  pageCount: Math.ceil(total / pageSize),
})

export type AuditAnswer = {
  rows: AuditLogRowDto[]
  // Past the rows, as a longer log would be; 400 and more stays a total only.
  total?: number
  failed?: boolean
  // Held back until the promise settles.
  held?: Promise<void>
}

/** GET /audit-log: `answer` sees the request's parameters; `onRequest` records them. */
export const auditLogHandler = (
  answer: (params: URLSearchParams) => AuditAnswer,
  onRequest?: (params: URLSearchParams) => void,
) =>
  http.get(API_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const params = new URL(request.url).searchParams
    onRequest?.(params)
    const { rows, total, failed, held } = answer(params)
    if (held) await held
    if (failed) return failure(500, 'INTERNAL')
    const pageNumber = Number(params.get('pageNumber') ?? 0)
    return HttpResponse.json(page(rows, total ?? rows.length, pageNumber, Number(params.get('pageSize'))))
  })

/** GET /audit-log/actors */
export const auditActorsHandler = (actors = auditActors) =>
  http.get(`${API_URL}/actors`, ({ request }) => (isAuthorized(request) ? HttpResponse.json(actors) : unauthorized()))

/** POST /audit-log/export: the file, slowly enough to show nothing races it; `onBody` records the filter. */
export const auditExportHandler = (csv: string | null, onBody?: (body: Record<string, unknown>) => void) =>
  http.post(`${API_URL}/export`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    onBody?.((await request.json()) as Record<string, unknown>)
    await delay(1)
    if (csv === null) return failure(500, 'INTERNAL')
    return new HttpResponse(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8' } })
  })
