import { INestApplication } from '@nestjs/common'
import { createHash, randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CUSTOMERS_TAG, ME_TAG } from '../../src/customer/config'
import { CUSTOMER_DATA_EXPORT_PATH, CUSTOMER_PARAM, ME_DATA_EXPORT_PATH } from '../../src/customer-data/config'
import { PERSONAL_DATA_MAP } from '../../src/customer-data/personal-data-map'
import { DocumentBytes } from '../../src/documents/document-bytes.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { participate } from '../booking/check-in-fixtures'
import { cardBooking, createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { jihStaffId } from '../customer-desk/desk-fixtures'
import { plantCredit } from '../sales/credit-fixtures'
import { anonymiseProfile } from '../utils/anonymised.utils'
import { accountIdOf, getAuthHeader, platformAdminToken } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { expectForeignCentre404, expectSignedIn, expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'
import { moneyRows } from './money-fixtures'
import { productRows } from './product-fixtures'

const CUSTOMER = PEOPLE_IDS.jihCustomer
const SEVER = CENTRE_IDS.sever
const SQUASH = CATALOGUE_IDS.activities.squash
const ME_URL = centreUrl('jih', `/${ME_TAG}/${ME_DATA_EXPORT_PATH}`)
const staffUrl = (id: string, slug = 'jih') =>
  centreUrl(slug, `/${CUSTOMERS_TAG}/${CUSTOMER_DATA_EXPORT_PATH.replace(`:${CUSTOMER_PARAM}`, id)}`)
const AT = new Date('2026-05-04T09:00:00.000Z')
const FILE_BYTES = 'canary file bytes'

/** What must be in the file: every personal value of the fixture, the merged duplicate's included. */
const PRESENT = {
  firstName: 'Kanárka',
  lastName: 'Zpěvná',
  dateOfBirth: '1990-03-14',
  email: 'canary.zpevna@example.cz',
  phone: '+420731000111',
  phoneRaw: '731 000 111',
  customerNumber: 'CANARY-1001',
  blockReason: 'Canary block reason',
  liveNote: 'Canary note, live',
  deletedNote: 'Canary note, soft-deleted',
  duplicateName: 'Duplikátová',
  duplicateEmail: 'canary.dup@example.cz',
  duplicateNote: 'Canary note on the duplicate',
  refundNote: 'Canary note on a refund',
  provider: 'Canary Scheme',
  fileBase64: Buffer.from(FILE_BYTES).toString('base64'),
  importExternalId: 'K-CANARY-77',
  importSource: 'Canary source',
  importMethodLabel: 'Canary method',
  importReference: 'VS-CANARY-77',
}
/** What must never be in the file of jih: Sever's data, staff identity, a mail's body, a bearer code. */
const SEVER_STRINGS = ['SeverCanaryName', 'sever.canary@example.sk', 'Sever canary note', '+421905000222']
const OUTBOX_PAYLOAD = 'CanaryPayloadBody'
const STAFF_NAMES = ['StaffCanaryFirst', 'StaffCanaryLast']
/** What a voucher's row and a failed attempt hold that the copy must leave out; the last four are in (passes design §9.2). */
const VOUCHER_HASH = 'canary-voucher-hash'
const VOUCHER_LAST4 = 'W8RD'
const ATTEMPT_IP_HASH = 'canary-attempt-ip-hash'
/** A real code's shape: a credential at the desk, so never in the copy (centre modules design §4.2). */
const ENTRY_TOKEN = 'CanaryEntryToken-CanaryEntryToken-CanaryEnt'

type Row = Record<string, unknown>
type CopyFile = Record<string, unknown> & { account: Row | null } & Record<
    | 'profiles'
    | 'people'
    | 'consents'
    | 'groupMemberships'
    | 'notes'
    | 'documents'
    | 'attendance'
    | 'benefitCards'
    | 'watches'
    | 'notifications'
    | 'accessLog'
    | 'payments'
    | 'refunds'
    | 'billingDocuments'
    | 'memberships'
    | 'vouchers'
    | 'discountCodesUsed'
    | 'importReferences'
    | 'importedPayments',
    Row[]
  > & {
    passes: (Row & { allowances: (Row & { uses: Row[] })[] })[]
    bookings: (Row & { events: Row[]; lines: Row[]; participantPersonIds: string[] })[]
    orders: (Row & { lines: Row[]; dueParts: Row[] })[]
    credit: (Row & { entries: Row[] })[]
  }

/**
 * Where each table the map marks as part of the copy shows in the file. A table added to `PERSONAL_DATA_MAP` with
 * `inCopy: true` has no line here, so the coverage test below fails until the step exports it and the fixture has a row.
 */
const COPY_SECTIONS: Record<string, (file: CopyFile) => unknown[]> = {
  customer_profile: (file) => file.profiles,
  customer_person: (file) => file.people,
  customer_note: (file) => file.notes,
  pricing_group_membership: (file) => file.groupMemberships,
  customer_consent: (file) => file.consents,
  booking: (file) => file.bookings,
  booking_participant: (file) => file.bookings.flatMap((booking) => booking.participantPersonIds),
  booking_event: (file) => file.bookings.flatMap((booking) => booking.events),
  booking_watch: (file) => file.watches,
  checkin_attendance: (file) => file.attendance,
  benefit_card_use: (file) => file.benefitCards,
  sales_order: (file) => file.orders,
  sales_order_line: (file) => file.orders.flatMap((order) => order.lines),
  sales_order_due_part: (file) => file.orders.flatMap((order) => order.dueParts),
  notification_outbox: (file) => file.notifications,
  payment: (file) => file.payments,
  payment_refund: (file) => file.refunds,
  billing_document: (file) => file.billingDocuments,
  ledger_account: (file) => file.credit,
  ledger_entry: (file) => file.credit.flatMap((account) => account.entries),
  product_pass: (file) => file.passes,
  product_pass_allowance: (file) => file.passes.flatMap((pass) => pass.allowances),
  product_pass_use: (file) => file.passes.flatMap((pass) => pass.allowances).flatMap((allowance) => allowance.uses),
  product_membership: (file) => file.memberships,
  product_gift_voucher: (file) => file.vouchers,
  product_discount_code_redemption: (file) => file.discountCodesUsed,
  document: (file) => file.documents,
  audit_personal_data_access: (file) => file.accessLog,
  identity_user_account: (file) => (file.account ? [file.account] : []),
  import_external_ref: (file) => file.importReferences,
  imported_payment: (file) => file.importedPayments,
}
/** Each of these stays out for a reason (design §2.1); a change here is a decision about the copy. */
const OUTSIDE_THE_COPY = [
  'customer_duplicate_dismissal',
  'payment_part',
  'payment_gateway_event',
  'ledger_transaction',
  'product_code_attempt',
  'audit_log_entry',
  'centre_support_grant',
  'identity_staff_member',
  'import_batch',
]

/**
 * GDPR-1, XC-3, XC-16 (customer-data-gdpr design §2.5, §5.3, §11 T3, §11.1): the copy as a direct download, for the
 * customer and for the desk. Every table of the catalog with `inCopy` is represented; soft-deleted rows are in; another
 * centre's data, staff identity and a mail's body are not.
 */
describe('Personal data export', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let duplicate: string
  let walkIn: string
  let receptionAccount: string
  let reception: string
  let bookingId: string
  let qrToken: string
  let severProfile: string

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    reception = await jihStaffId(db, 'test-reception')
    receptionAccount = await accountIdOf(db, 'test-reception')
    await db.userAccount.update({
      where: { id: receptionAccount },
      data: { firstName: STAFF_NAMES[0], lastName: STAFF_NAMES[1] },
    })
    const account = await accountIdOf(db, 'test-customer')

    await inCentre(db, JIH, async (tx) => {
      await tx.customerProfile.update({
        where: { id: CUSTOMER },
        data: {
          emailNormalized: PRESENT.email,
          phoneE164: PRESENT.phone,
          phoneRaw: PRESENT.phoneRaw,
          customerNumber: PRESENT.customerNumber,
          entryToken: ENTRY_TOKEN,
          blockedAt: AT,
          blockReason: PRESENT.blockReason,
          blockedByStaffId: reception,
          updatedBy: receptionAccount,
        },
      })
      await tx.person.updateMany({
        where: { customerProfileId: CUSTOMER, relation: 'self' },
        data: {
          firstName: PRESENT.firstName,
          lastName: PRESENT.lastName,
          dateOfBirth: new Date(`${PRESENT.dateOfBirth}T00:00:00.000Z`),
        },
      })
      const note = { centreId: JIH, customerProfileId: CUSTOMER, authorStaffId: reception }
      await tx.customerNote.create({ data: { ...note, text: PRESENT.liveNote } })
      await tx.customerNote.create({ data: { ...note, text: PRESENT.deletedNote, deletedAt: AT } })
      await tx.consentRecord.create({
        data: {
          centreId: JIH,
          customerProfileId: CUSTOMER,
          kind: 'marketing',
          granted: true,
          source: 'desk',
          givenAt: AT,
        },
      })

      duplicate = await deskProfile(tx, {
        firstName: 'Kačena',
        lastName: PRESENT.duplicateName,
        phoneE164: '+420731000999',
      })
      await tx.customerProfile.update({
        where: { id: duplicate },
        data: { emailNormalized: PRESENT.duplicateEmail, mergedIntoId: CUSTOMER, mergedAt: AT },
      })
      await tx.customerNote.create({
        data: {
          centreId: JIH,
          customerProfileId: duplicate,
          authorStaffId: reception,
          text: PRESENT.duplicateNote,
        },
      })

      const startsAt = new Date('2026-05-02T16:00:00.000Z')
      const booked = await cardBooking(tx, {
        profileId: CUSTOMER,
        startsAt,
        status: 'no_show',
        fee: { kind: 'no_show_fee', amountMinor: 10_000, dueMinor: 10_000, at: AT },
      })
      bookingId = booked.bookingId
      await participate(tx, bookingId, CUSTOMER)
      const staffRefs = { createdByStaffId: reception, updatedBy: receptionAccount }
      const row = await tx.booking.update({ where: { id: bookingId }, data: staffRefs, select: { qrToken: true } })
      qrToken = row.qrToken
      await tx.order.update({ where: { id: booked.orderId }, data: staffRefs })
      await tx.bookingEvent.create({
        data: {
          centreId: JIH,
          bookingId,
          kind: 'status_changed',
          actorKind: 'staff',
          actorAccountId: receptionAccount,
          details: { staffNote: STAFF_NAMES[0] },
        },
      })
      const self = await tx.person.findFirstOrThrow({ where: { customerProfileId: CUSTOMER, relation: 'self' } })
      const attendance = {
        centreId: JIH,
        bookingId,
        personId: self.id,
        staffId: reception,
        method: 'desk_manual' as const,
        checkedInAt: startsAt,
      }
      await tx.attendance.create({ data: { ...attendance, day: new Date('2026-05-02T00:00:00.000Z') } })
      await tx.attendance.create({ data: { ...attendance, day: new Date('2026-05-01T00:00:00.000Z'), deletedAt: AT } })
      const provider = await tx.benefitProvider.create({
        data: { centreId: JIH, name: PRESENT.provider, mark: 'CS', enabled: true },
      })
      await tx.benefitCardUse.create({
        data: {
          centreId: JIH,
          bookingId,
          providerId: provider.id,
          cardsDeclared: 2,
          minutesPerCard: 30,
          cardsUsed: 2,
          coveredMinutes: 60,
          coveredMinor: 30_000,
          confirmedByStaffId: reception,
          confirmedAt: AT,
        },
      })
      const watch = { centreId: JIH, customerProfileId: CUSTOMER, activityId: SQUASH, part: 'all_day' as const }
      await tx.bookingWatch.create({ data: { ...watch, date: new Date('2026-06-01T00:00:00.000Z') } })
      await tx.bookingWatch.create({ data: { ...watch, date: new Date('2026-06-02T00:00:00.000Z'), deletedAt: AT } })
      await tx.notificationOutbox.create({
        data: {
          centreId: JIH,
          recipientProfileId: CUSTOMER,
          kind: 'booking_confirmed',
          language: 'cs',
          dedupeKey: `booking_confirmed:${bookingId}`,
          payload: { bookingId, body: OUTBOX_PAYLOAD },
          sendAfter: AT,
        },
      })
      await tx.personalDataAccess.createMany({
        data: [
          {
            centreId: JIH,
            customerProfileId: CUSTOMER,
            kind: 'card_view',
            actorAccountId: receptionAccount,
            createdAt: AT,
          },
          {
            centreId: JIH,
            customerProfileId: CUSTOMER,
            kind: 'support_view',
            actorAccountId: receptionAccount,
            supportGrantId: randomUUID(),
            createdAt: AT,
          },
        ],
      })
      const file = { id: randomUUID(), bytes: Buffer.from(FILE_BYTES) }
      const document = {
        centreId: JIH,
        subjectProfileId: CUSTOMER,
        kind: 'receipt_pdf' as const,
        sensitivity: 'personal' as const,
        contentType: 'application/pdf',
        byteSize: file.bytes.length,
        sha256: createHash('sha256').update(file.bytes).digest('hex'),
      }
      const storageKey = `${JIH}/${file.id}.pdf`
      await app.get(DocumentBytes).write(storageKey, file.bytes)
      await tx.document.create({ data: { ...document, id: file.id, storageKey } })
      // Its row exists, its file does not: the copy still answers.
      const missing = randomUUID()
      await tx.document.create({ data: { ...document, id: missing, storageKey: `${JIH}/${missing}.pdf` } })

      const source = await tx.importSource.create({
        data: { centreId: JIH, system: 'csv', label: PRESENT.importSource },
      })
      const grant = await tx.supportGrant.create({ data: { centreId: JIH, reason: 'export fixture' } })
      const importBatch = await tx.importBatch.create({
        data: { centreId: JIH, sourceId: source.id, supportGrantId: grant.id, cutoverAt: new Date(AT) },
      })
      await tx.externalRef.create({
        data: {
          centreId: JIH,
          sourceId: source.id,
          lastBatchId: importBatch.id,
          entityType: 'customer_profile',
          externalId: PRESENT.importExternalId,
          entityId: duplicate,
          checksum: 'a'.repeat(64),
        },
      })
      await tx.importedPayment.create({
        data: {
          centreId: JIH,
          customerProfileId: CUSTOMER,
          importBatchId: importBatch.id,
          paidAt: new Date(AT),
          amountMinor: 5_000,
          currency: 'CZK',
          methodLabel: PRESENT.importMethodLabel,
          reference: PRESENT.importReference,
        },
      })

      await moneyRows(tx, {
        profileId: CUSTOMER,
        orderId: booked.orderId,
        bookingId,
        staffId: reception,
        updatedBy: receptionAccount,
        note: PRESENT.refundNote,
      })
      const { voucherIds } = await productRows(tx, {
        profileId: CUSTOMER,
        duplicateId: duplicate,
        orderId: booked.orderId,
        staffId: reception,
        attemptIpHash: ATTEMPT_IP_HASH,
      })
      for (const [i, id] of voucherIds.entries())
        await tx.giftVoucher.update({
          where: { id },
          data: { codeHash: `${VOUCHER_HASH}-${String(i)}`, codeLast4: VOUCHER_LAST4 },
        })

      walkIn = await deskProfile(tx, { firstName: 'Vilém', lastName: 'Přepážka', phoneE164: '+420731000333' })
    })

    await inCentre(db, SEVER, async (tx) => {
      const profile = await tx.customerProfile.findFirstOrThrow({
        where: { centreId: SEVER, userAccountId: account },
        select: { id: true },
      })
      severProfile = profile.id
      await tx.customerProfile.update({
        where: { id: profile.id },
        data: { emailNormalized: SEVER_STRINGS[1], phoneE164: SEVER_STRINGS[3] },
      })
      await tx.person.updateMany({
        where: { customerProfileId: profile.id, relation: 'self' },
        data: { firstName: SEVER_STRINGS[0] },
      })
      const staff = await tx.staffMember.findFirstOrThrow({ where: { centreId: SEVER }, select: { id: true } })
      await tx.customerNote.create({
        data: {
          centreId: SEVER,
          customerProfileId: profile.id,
          authorStaffId: staff.id,
          text: SEVER_STRINGS[2] ?? '',
        },
      })
    })
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const exportOwn = () => api().post(ME_URL).set(getAuthHeader('test-customer'))
  const exportAs = (
    identity: 'test-centre-admin' | 'test-reception-refund' | 'test-reception',
    id: string = CUSTOMER,
  ) => api().post(staffUrl(id)).set(getAuthHeader(identity))
  const copyOf = (res: request.Response) => JSON.parse(res.text) as CopyFile
  const exportRows = (customerProfileId: string) =>
    inCentre(db, JIH, (tx) =>
      tx.personalDataAccess.findMany({
        where: { customerProfileId, kind: 'export' },
        select: { actorAccountId: true },
        orderBy: { id: 'asc' },
      }),
    )
  const exportAudit = () =>
    inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.findMany({
        where: { entityType: 'CustomerExport' },
        select: { actorAccountId: true, actorKind: true, entityId: true, newValues: true },
        orderBy: { id: 'asc' },
      }),
    )

  describe('[POST] /me/data-export', () => {
    it('answers an attachment that is never stored, in the pinned format', async () => {
      const res = await exportOwn().expect(200)
      expect(res.headers['content-type']).toBe('application/json')
      expect(res.headers['content-disposition']).toBe('attachment; filename="book-a-sport-data-jih.json"')
      expect(res.headers['cache-control']).toBe('no-store')
      const file = copyOf(res)
      expect(Object.keys(file)).toEqual([
        'format',
        'generatedAt',
        'centre',
        'account',
        'profiles',
        'people',
        'consents',
        'groupMemberships',
        'notes',
        'bookings',
        'orders',
        'attendance',
        'benefitCards',
        'watches',
        'notifications',
        'documents',
        'accessLog',
        'payments',
        'refunds',
        'billingDocuments',
        'credit',
        'passes',
        'memberships',
        'vouchers',
        'discountCodesUsed',
        'importReferences',
        'importedPayments',
      ])
      expect(file.format).toBe('bookthesport.personal-data/1')
      expect(file.centre).toEqual({ name: expect.any(String), slug: 'jih' })
      expect(file.account).toEqual({
        email: expect.any(String),
        firstName: 'Test',
        lastName: expect.any(String),
        emailVerified: true,
        createdAt: expect.any(String),
      })
    })

    it('holds every canary, the merged duplicate and the staff notes and block reason included', async () => {
      const { text } = await exportOwn().expect(200)
      for (const [canary, value] of Object.entries(PRESENT))
        expect({ canary, present: text.includes(value) }).toEqual({ canary, present: true })
    })

    describe('coverage of the catalog', () => {
      it('leaves out only the tables decided to stay out', () => {
        expect(PERSONAL_DATA_MAP.filter((entry) => !entry.inCopy).map((entry) => entry.table)).toEqual(OUTSIDE_THE_COPY)
      })

      it.each(PERSONAL_DATA_MAP.filter((entry) => entry.inCopy).map((entry) => entry.table))(
        'represents %s',
        async (table) => {
          const section = COPY_SECTIONS[table]
          if (!section) throw new Error(`${table} is marked inCopy, but nothing says where it shows in the file.`)
          expect(section(copyOf(await exportOwn().expect(200))).length).toBeGreaterThan(0)
        },
      )
    })

    it('states the balance and its expiry, with a credit payment and a payout (credit design §8.3)', async () => {
      const settings = (creditExpiryMonths: number | null) =>
        inCentre(db, JIH, (tx) => tx.centreSettings.update({ where: { centreId: JIH }, data: { creditExpiryMonths } }))
      const expectedBefore = copyOf(await exportOwn().expect(200)).credit
      const payments = { payment: randomUUID(), refund: randomUUID() }
      await inCentre(db, JIH, async (tx) => {
        await plantCredit(tx, CUSTOMER, 50_000, AT)
        const { id: orderId } = await tx.order.findFirstOrThrow({ where: { customerProfileId: CUSTOMER } })
        const { id: ledgerTransactionId } = await tx.ledgerTransaction.create({
          data: { centreId: JIH, kind: 'refund', actorKind: 'staff', currency: 'CZK', occurredAt: AT },
        })
        await tx.payment.create({
          data: {
            id: payments.payment,
            centreId: JIH,
            customerProfileId: CUSTOMER,
            tender: 'credit',
            status: 'paid',
            amountMinor: 12_300,
            currency: 'CZK',
            paidAt: AT,
          },
        })
        await tx.refund.create({
          data: {
            id: payments.refund,
            centreId: JIH,
            orderId,
            ledgerTransactionId,
            actorKind: 'staff',
            target: 'original_method',
            tender: 'cash',
            status: 'accepted',
            reason: 'credit_payout',
            amountMinor: 4_500,
            acceptedAt: AT,
          },
        })
      })
      await settings(12)
      const file = copyOf(await exportOwn().expect(200))
      await settings(null)
      const ownAccount = file.credit.find((account) => account.customerProfileId === CUSTOMER)
      const balanceBefore = expectedBefore.find((account) => account.customerProfileId === CUSTOMER)?.balanceMinor
      expect(ownAccount).toEqual(
        expect.objectContaining({
          balanceMinor: Number(balanceBefore ?? 0) + 50_000,
          expiresOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        }),
      )
      expect(ownAccount?.entries).toEqual(
        expect.arrayContaining([expect.objectContaining({ amountMinor: 50_000, kind: 'opening_balance' })]),
      )
      expect(file.payments).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: payments.payment, tender: 'credit' })]),
      )
      expect(file.refunds).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: payments.refund, reason: 'credit_payout', paymentId: null, tender: 'cash' }),
        ]),
      )
      const noRule = copyOf(await exportOwn().expect(200)).credit.find(
        (account) => account.customerProfileId === CUSTOMER,
      )
      expect(noRule?.expiresOn).toBeNull()
    })

    it('has soft-deleted rows, with when they were deleted', async () => {
      const file = copyOf(await exportOwn().expect(200))
      const deleted = (rows: Row[]) => rows.filter((row) => row.deletedAt !== null).length
      expect(file.notes.find((note) => note.text === PRESENT.deletedNote)).toEqual(
        expect.objectContaining({ deletedAt: AT.toISOString() }),
      )
      expect({
        notes: deleted(file.notes),
        watches: deleted(file.watches),
        attendance: deleted(file.attendance),
      }).toEqual({ notes: 1, watches: 1, attendance: 1 })
      expect(file.notes).toHaveLength(3)
      expect(file.watches).toHaveLength(2)
      expect(file.attendance).toHaveLength(2)
    })

    it('reads the survivor first, its bookings with activity, court, lines and events', async () => {
      const file = copyOf(await exportOwn().expect(200))
      expect(file.profiles.map((profile) => profile.id)).toEqual([CUSTOMER, duplicate])
      const booking = file.bookings.find((row) => row.id === bookingId)
      expect(booking).toEqual(
        expect.objectContaining({
          status: 'no_show',
          activityName: 'Squash',
          courtName: 'Kurt 4',
          lines: expect.arrayContaining([expect.objectContaining({ kind: 'no_show_fee', amountMinor: 10_000 })]),
        }),
      )
      expect(booking?.events[0]).toEqual({
        kind: 'created',
        fromStatus: null,
        toStatus: 'no_show',
        actorKind: 'system',
        limitStrike: false,
        createdAt: expect.any(String),
      })
    })

    it("holds no other centre's data, no staff identity, no mail body and no booking code", async () => {
      const { text } = await exportOwn().expect(200)
      const account = await accountIdOf(db, 'test-reception')
      for (const absent of [
        ...SEVER_STRINGS,
        severProfile,
        ...STAFF_NAMES,
        reception,
        account,
        OUTBOX_PAYLOAD,
        qrToken,
        VOUCHER_HASH,
        ATTEMPT_IP_HASH,
        ENTRY_TOKEN,
      ])
        expect({ absent, present: text.includes(absent) }).toEqual({ absent, present: false })
    })

    it('lists who looked as a category and when, never who', async () => {
      await exportOwn().expect(200)
      const file = copyOf(await exportOwn().expect(200))
      expect(file.accessLog).toEqual(
        expect.arrayContaining([
          { at: AT.toISOString(), kind: 'card_view', actor: 'staff' },
          { at: AT.toISOString(), kind: 'support_view', actor: 'support' },
          { at: expect.any(String), kind: 'export', actor: 'you' },
        ]),
      )
    })

    it('leaves a missing file without its bytes and still answers', async () => {
      const file = copyOf(await exportOwn().expect(200))
      expect(file.documents.map((document) => document.contentBase64)).toEqual(
        expect.arrayContaining([PRESENT.fileBase64, null]),
      )
      expect(file.documents.every((document) => !('storageKey' in document))).toBe(true)
    })

    it('logs each copy with a null actor, so an anonymised profile never points at a kept login', async () => {
      const before = await exportRows(CUSTOMER)
      await exportOwn().expect(200)
      const after = await exportRows(CUSTOMER)
      expect(after).toHaveLength(before.length + 1)
      expect(after.at(-1)).toEqual({ actorAccountId: null })
    })

    describe('security', () => {
      it('needs a sign-in', async () => {
        await expectSignedIn(app, 'post', ME_URL)
        await api()
          .post(ME_URL)
          .set(getAuthHeader('test-customer', { expired: true }))
          .expect(401)
      })

      it('answers 404 to a staff member with no profile here', async () => {
        const res = await api().post(ME_URL).set(getAuthHeader('test-reception')).expect(404)
        expect(res.body).toEqual({
          statusCode: 404,
          code: 'PROFILE_NOT_FOUND',
          message: 'You have no profile at this centre yet.',
        })
      })

      it("takes the profile from the token: the other centre's file holds only that centre", async () => {
        const res = await api()
          .post(centreUrl('sever', `/${ME_TAG}/${ME_DATA_EXPORT_PATH}`))
          .set(getAuthHeader('test-customer'))
          .expect(200)
        expect(res.text).toContain(SEVER_STRINGS[0])
        for (const [canary, value] of Object.entries(PRESENT))
          expect({ canary, present: res.text.includes(value) }).toEqual({ canary, present: false })
      })
    })
  })

  describe('[POST] /customers/:customerId/data-export', () => {
    it('gives the centre admin the same file with no account', async () => {
      const res = await exportAs('test-centre-admin').expect(200)
      expect(res.headers['content-disposition']).toBe('attachment; filename="book-a-sport-data-jih.json"')
      expect(res.headers['cache-control']).toBe('no-store')
      const file = copyOf(res)
      expect(file.account).toBeNull()
      for (const value of Object.values(PRESENT)) expect(res.text).toContain(value)
    })

    it('gives a walk-in their copy through reception with the Export permission, logged with the actor', async () => {
      const auditBefore = await exportAudit()
      const res = await exportAs('test-reception-refund', walkIn).expect(200)
      expect(copyOf(res).people).toEqual([expect.objectContaining({ firstName: 'Vilém', lastName: 'Přepážka' })])
      const actor = await accountIdOf(db, 'test-reception-refund')
      expect(await exportRows(walkIn)).toEqual([{ actorAccountId: actor }])
      expect((await exportAudit()).slice(auditBefore.length)).toEqual([
        {
          actorAccountId: actor,
          actorKind: 'staff',
          entityId: walkIn,
          newValues: { format: 'json', groupId: null, rowCount: 1 },
        },
      ])
    })

    it('refuses reception without the Export permission, and logs nothing', async () => {
      const before = await exportRows(CUSTOMER)
      const res = await exportAs('test-reception').expect(403)
      expect(res.body).toEqual({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'An export needs the Export permission.',
      })
      expect(await exportRows(CUSTOMER)).toEqual(before)
    })

    it('answers 409 for a merged id, with the survivor', async () => {
      const res = await exportAs('test-centre-admin', duplicate).expect(409)
      expect(res.body).toEqual(expect.objectContaining({ code: 'CUSTOMER_MERGED', details: [CUSTOMER] }))
    })

    it('answers 409 for an anonymised profile: nothing of them is left to copy', async () => {
      const gone = await inCentre(db, JIH, async (tx) => {
        const id = await deskProfile(tx, { firstName: 'Odešlý', lastName: 'Zákazník', phoneE164: '+420731000444' })
        await anonymiseProfile(tx, id, AT)
        return id
      })
      const res = await exportAs('test-centre-admin', gone).expect(409)
      expect(res.body).toEqual(expect.objectContaining({ code: 'CUSTOMER_ANONYMISED' }))
    })

    describe('security', () => {
      it('is a staff route from reception up', async () => {
        await expectStaffProtected(app, 'post', staffUrl(CUSTOMER), { minRole: StaffRoleEnum.RECEPTION })
      })

      it("answers 404 for another centre's id and for a stranger", async () => {
        await expectForeignCentre404(app, 'post', staffUrl(severProfile))
        await expectForeignCentre404(app, 'post', staffUrl(randomUUID()))
        await api().post(staffUrl('not-a-uuid')).set(getAuthHeader('test-centre-admin')).expect(400)
      })

      it('admits no staff of another centre', async () => {
        const res = await api().post(staffUrl(CUSTOMER)).set(getAuthHeader('test-sever-reception'))
        expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
          status: 404,
          code: 'NOT_FOUND',
        })
      })

      it('admits no support reader, not even with an active grant', async () => {
        try {
          await createSupportGrant(db, 'active')
          const res = await api().post(staffUrl(CUSTOMER)).set(platformAdminToken())
          expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
            status: 404,
            code: 'NOT_FOUND',
          })
        } finally {
          await deleteSupportGrants(db)
        }
      })
    })
  })
})
