import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { Prisma } from '../../generated/prisma'
import { ANONYMISE_PATH } from '../../src/customer-data/config'
import { PERSONAL_DATA_MAP } from '../../src/customer-data/personal-data-map'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createCardTestApp } from '../customer-desk/card-fixtures'
import { customerUrl, jihStaffId } from '../customer-desk/desk-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { inCentre } from '../utils/centre.utils'
import {
  allTables,
  CANARY,
  centreSnapshot,
  JIH,
  needlesOf,
  RichProfile,
  richProfile,
  rowCount,
  scanForCanaries,
  SEVER,
  SURVIVOR,
} from './erasure-fixtures'

/** Tables §2.1 maps but this fixture has no row in: not reachable from a profile, or the login's own. */
const NOT_FILLED = ['centre_support_grant', 'identity_user_account', 'identity_staff_member']

/**
 * Customer-data design §2.1, §11 T2: after an erasure every table of the schema is scanned as `to_jsonb(row)::text` for
 * everything that identified the person. The scan is generic over the catalog, so a table a later card adds is read with
 * no change here. It proves itself in both directions: it finds every canary before the erasure, and a leftover planted
 * after it.
 */
describe('Erasure canary scan', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let rich: RichProfile
  let needles: string[]
  let severBefore: Record<string, string[]>
  let foundBefore: string[]

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    rich = await richProfile(app, db)
    needles = needlesOf(rich.accountId)
    severBefore = await centreSnapshot(db, SEVER)
    foundBefore = await scanForCanaries(db, JIH, needles)
    const res = await request(app.getHttpServer())
      .post(customerUrl(ANONYMISE_PATH, SURVIVOR))
      .set(getAuthHeader('test-centre-admin'))
      .send({ acceptDebt: true })
    expect({ status: res.status, body: res.status === 200 ? null : (res.body as unknown) }).toEqual({
      status: 200,
      body: null,
    })
  })

  afterAll(async () => {
    await app.close()
  })

  it('found every canary before the erasure, so finding none afterwards means something', () => {
    const found = new Set(foundBefore.map((hit) => hit.slice(hit.indexOf(': ') + 2)))
    expect(needles.filter((needle) => !found.has(needle))).toEqual([])
  })

  it('reads a table for every entry of PERSONAL_DATA_MAP, each filled by the fixture', async () => {
    const tables = await allTables(db)
    const mapped = PERSONAL_DATA_MAP.map((entry) => entry.table)
    expect(mapped.filter((table) => !tables.includes(table))).toEqual([])
    const empty: string[] = []
    for (const table of mapped.filter((name) => !NOT_FILLED.includes(name))) {
      // Rows that an erasure deletes are gone by now, which the treatment assertion below covers.
      const treatment = PERSONAL_DATA_MAP.find((entry) => entry.table === table)?.erasure
      if (treatment !== 'deleted' && (await rowCount(db, JIH, table)) === 0) empty.push(table)
    }
    expect(empty).toEqual([])
  })

  it('finds no canary in any table after the erasure', async () => {
    // The login stays for Sever (design §2.4), so its own mirror row is the one row left out.
    expect(await scanForCanaries(db, JIH, needles, { keptAccountId: rich.accountId })).toEqual([])
  })

  it('applies each treatment of §2.1, soft-deleted rows included', async () => {
    const counts = await inCentre(db, JIH, async (tx) => {
      const profileIds = [SURVIVOR, rich.duplicateId]
      const where = { customerProfileId: { in: profileIds } }
      // Raw counts: the soft-delete extension hides soft-deleted rows from a read.
      const raw = async (table: string): Promise<number> => {
        const [row] = await tx.$queryRawUnsafe<{ n: number }[]>(
          `SELECT count(*)::int AS n FROM "${table}" WHERE customer_profile_id = ANY ($1::uuid[])`,
          profileIds,
        )
        return row?.n ?? -1
      }
      return {
        notes: await raw('customer_note'),
        watches: await raw('booking_watch'),
        memberships: await tx.customerGroupMembership.count({ where }),
        dismissals: await tx.customerDuplicateDismissal.count({ where: { profileAId: SURVIVOR } }),
        consents: (await tx.consentRecord.count({ where })) > 0,
        documents: await tx.document.count({ where: { subjectProfileId: { in: profileIds } } }),
        // Passes design §9.1: holdings stay on the anonymised profile, a voucher stays valid and loses its purchaser.
        passes: await tx.pass.count({ where: { holderProfileId: SURVIVOR } }),
        allowances: await tx.passAllowance.count({ where: { pass: { holderProfileId: SURVIVOR } } }),
        passUses: await tx.passUse.count({ where: { allowance: { pass: { holderProfileId: SURVIVOR } } } }),
        productMemberships: await tx.membership.count({ where: { customerProfileId: SURVIVOR } }),
        redemptions: await tx.discountCodeRedemption.count({ where: { customerProfileId: SURVIVOR } }),
        vouchers: await tx.giftVoucher.findMany({
          where: { id: { in: rich.voucherIds } },
          select: { purchaserProfileId: true, voidedAt: true, deletedAt: true },
        }),
        codeAttempts: await tx.codeAttempt.count({ where }),
      }
    })
    const validWithoutPurchaser = { purchaserProfileId: null, voidedAt: null, deletedAt: null }
    expect(counts).toEqual({
      notes: 0,
      watches: 0,
      memberships: 0,
      dismissals: 0,
      consents: true,
      documents: 1,
      passes: 1,
      allowances: 1,
      passUses: 1,
      productMemberships: 1,
      redemptions: 1,
      vouchers: [validWithoutPurchaser, validWithoutPurchaser],
      codeAttempts: 0,
    })
  })

  it('anonymises the survivor and the duplicate in place, under the fixed label of the centre', async () => {
    const profiles = await inCentre(db, JIH, (tx) =>
      tx.customerProfile.findMany({
        where: { id: { in: [SURVIVOR, rich.duplicateId] } },
        include: { people: { select: { firstName: true, lastName: true, dateOfBirth: true, searchName: true } } },
      }),
    )
    expect(profiles).toHaveLength(2)
    for (const profile of profiles) {
      expect(profile).toMatchObject({
        emailNormalized: null,
        phoneE164: null,
        phoneRaw: null,
        userAccountId: null,
        preferredPickMode: null,
        bookingLimitLiftedAt: null,
        lastActivityAt: null,
        importedLastVisitAt: null,
        blockedAt: null,
        blockReason: null,
        blockedByStaffId: null,
        updatedBy: null,
        trustedPayLater: false,
        reminderEmails: false,
        language: 'cs',
        customerNumber: `anon-${profile.id}`,
        anonymisedAt: profile.deletedAt,
      })
      expect(profile.anonymisedAt).not.toBeNull()
      expect(profile.people).toEqual([
        { firstName: 'Anonymizovaný', lastName: 'profil', dateOfBirth: null, searchName: 'anonymizovany profil' },
      ])
    }
  })

  it('writes one CustomerErasure entry per profile, with no personal value', async () => {
    const entries = await inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.findMany({
        where: { entityType: 'CustomerErasure' },
        orderBy: { id: 'asc' },
        select: { entityId: true, actorKind: true, oldValues: true, newValues: true },
      }),
    )
    expect(entries).toEqual([
      {
        entityId: SURVIVOR,
        actorKind: 'staff',
        oldValues: expect.anything() as object,
        newValues: {
          trigger: 'staff',
          survivorId: SURVIVOR,
          counts: {
            watches: 2,
            bookingEvents: expect.any(Number) as number,
            refundNotes: 1,
            vouchers: 2,
            codeAttempts: 2,
            importRefs: 1,
            importTombstones: 3,
            importStagingRows: 0,
            importedPayments: 1,
            notes: 3,
            memberships: expect.any(Number) as number,
            dismissals: 1,
            people: 2,
            profiles: 2,
          },
        },
      },
      {
        entityId: rich.duplicateId,
        actorKind: 'staff',
        oldValues: expect.anything() as object,
        newValues: { trigger: 'staff', survivorId: SURVIVOR },
      },
    ])
  })

  it("leaves Sever's rows byte-identical, the shared login's history there included", async () => {
    expect(await centreSnapshot(db, SEVER)).toEqual(severBefore)
    expect(severBefore.customer_profile?.some((row) => row.includes(rich.accountId))).toBe(true)
    expect(severBefore.booking_event?.some((row) => row.includes(rich.accountId))).toBe(true)
  })

  // Last: it leaves leftovers behind on purpose.
  it('fails on a leftover planted in any table: the scan is the guarantee', async () => {
    const staffId = await jihStaffId(db, 'test-reception')
    await inCentre(db, JIH, async (tx) => {
      const bookingId = rich.benefitBookingId
      await tx.customerNote.create({
        data: {
          centreId: JIH,
          customerProfileId: SURVIVOR,
          authorStaffId: staffId,
          text: CANARY.note,
          deletedAt: new Date(),
        },
      })
      await tx.person.create({
        data: {
          centreId: JIH,
          customerProfileId: SURVIVOR,
          relation: 'child',
          firstName: CANARY.firstName,
          lastName: 'Rodina',
        },
      })
      await tx.bookingEvent.create({
        data: {
          centreId: JIH,
          bookingId,
          kind: 'created',
          actorKind: 'system',
          details: { email: CANARY.email } satisfies Prisma.InputJsonObject,
        },
      })
      await tx.notificationOutbox.create({
        data: {
          centreId: JIH,
          recipientProfileId: SURVIVOR,
          kind: 'booking_confirmed',
          language: 'cs',
          dedupeKey: `planted:${randomUUID()}`,
          payload: { phone: CANARY.phoneE164 },
          sendAfter: new Date(),
        },
      })
      await tx.auditLogEntry.create({
        data: {
          centreId: JIH,
          actorKind: 'staff',
          entityType: 'CustomerProfile',
          entityId: SURVIVOR,
          newValues: { reason: CANARY.blockReason },
        },
      })
      await tx.personalDataAccess.create({
        data: { centreId: JIH, customerProfileId: SURVIVOR, kind: 'card_view', actorAccountId: rich.accountId },
      })
      await tx.booking.update({ where: { id: bookingId }, data: { updatedBy: rich.accountId } })
      await tx.attendance.updateMany({ where: { bookingId }, data: { updatedBy: rich.accountId } })
      await tx.benefitCardUse.update({
        where: { centreId_bookingId: { centreId: JIH, bookingId } },
        data: { updatedBy: rich.accountId },
      })
      await tx.checkInKiosk.updateMany({ data: { updatedBy: rich.accountId } })
      await tx.orderLine.updateMany({ where: { bookingId }, data: { label: CANARY.customerNumber } })
    })
    const hits = await scanForCanaries(db, JIH, needles, { keptAccountId: rich.accountId })
    expect([...new Set(hits.map((hit) => hit.slice(0, hit.indexOf(':'))))].sort()).toEqual(
      [
        'audit_log_entry',
        'audit_personal_data_access',
        'benefit_card_use',
        'booking',
        'booking_event',
        'checkin_attendance',
        'checkin_kiosk',
        'customer_note',
        'customer_person',
        'notification_outbox',
        'sales_order_line',
      ].sort(),
    )
    // Each by what was planted there: the needle, not only its table.
    for (const hit of [
      `booking_event: ${CANARY.email}`,
      `notification_outbox: ${CANARY.phoneE164}`,
      `audit_log_entry: ${CANARY.blockReason}`,
      `customer_note: ${CANARY.note}`,
      `sales_order_line: ${CANARY.customerNumber}`,
      `booking: ${rich.accountId}`,
      `checkin_attendance: ${rich.accountId}`,
      `benefit_card_use: ${rich.accountId}`,
      `checkin_kiosk: ${rich.accountId}`,
      `audit_personal_data_access: ${rich.accountId}`,
    ])
      expect(hits).toContain(hit)
  })
})
