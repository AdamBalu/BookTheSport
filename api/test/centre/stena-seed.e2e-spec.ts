import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TEST_IDENTITIES } from '../../prisma/seed/identities.seed'
import { SEED_COUNTERS } from '../../prisma/seed/seed-counts'
import { STENA_ENTRY_CODES, STENA_IDS } from '../../prisma/seed/stena.seed'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { CENTRE_CONTEXT_TAG } from '../../src/centre/config'
import { CENTRES_PATH, MODULES_PATH } from '../../src/platform/centres/config'
import { PLATFORM_TAG } from '../../src/platform/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ARRIVE_PATH, RECEPTION_ENTRIES_PATH, UNDO_ENTRY_PATH } from '../../src/products/config'
import { createTestApp } from '../create-app'
import { seedAll } from '../payments/seed-all'
import { ownerDb } from '../test-db'
import { getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'

const STENA = CENTRE_IDS.stena
const I = STENA_IDS
const TZ = 'Europe/Prague'
const NOW = '2026-11-02T10:00:00.000Z'
const TEN_ENTRIES_USE_MINOR = 19_000
const ENTRIES = centreUrl('stena', `/${RECEPTION_ENTRIES_PATH}`)
const ARRIVE = `${ENTRIES}/${ARRIVE_PATH}`
const CONTEXT = centreUrl('stena', `/${CENTRE_CONTEXT_TAG}`)
const MODULES = `/${PLATFORM_TAG}/${CENTRES_PATH}/${STENA}/${MODULES_PATH}`

/** What main's seed left at each centre at `NOW`, before `stena` existed; a table with no row here has none. */
const PINNED: Record<string, Record<string, number>> = {
  jih: {
    centre_site: 1,
    identity_staff_member: 5,
    customer_profile: 52,
    customer_profile_blocked: 1,
    customer_profile_merged: 1,
    customer_profile_anonymised: 1,
    customer_note: 3,
    centre_support_grant: 1,
    customer_person: 52,
    customer_consent: 19,
    document: 4,
    centre_photo: 3,
    catalogue_activity: 7,
    catalogue_resource: 19,
    catalogue_resource_activity: 20,
    catalogue_add_on: 3,
    catalogue_opening_schedule: 1,
    catalogue_opening_hours: 7,
    catalogue_opening_exception: 13,
    catalogue_resource_closure: 1,
    pricing_customer_group: 5,
    pricing_group_membership: 8,
    pricing_price_list: 8,
    pricing_price_row: 15,
    pricing_price_cell: 20,
    pricing_surcharge: 1,
    centre_settings: 1,
    booking_cancellation_policy: 2,
    booking_cancellation_tier: 5,
    sales_order: 332,
    sales_order_line: 301,
    sales_order_due_part: 292,
    booking: 270,
    booking_participant: 270,
    booking_event: 484,
    booking_watch: 3,
    checkin_attendance: 59,
    checkin_kiosk: 1,
    benefit_provider: 2,
    benefit_coverage: 3,
    benefit_card_use: 64,
    notification_outbox: 263,
    centre_company: 1,
    payment_gateway_account: 1,
    ledger_transaction: 478,
    product: 10,
    product_pass: 5,
    product_pass_use: 8,
    product_membership: 1,
    product_gift_voucher: 1,
    product_discount_code: 2,
    product_discount_code_redemption: 49,
    customer_credit_account: 10,
    payment: 112,
    payment_refund: 4,
    billing_document: 115,
    audit_log_entry: 14,
    audit_personal_data_access: 17,
  },
  sever: {
    centre_site: 1,
    identity_staff_member: 2,
    customer_profile: 4,
    customer_person: 4,
    customer_consent: 6,
    catalogue_activity: 1,
    catalogue_resource: 2,
    catalogue_resource_activity: 2,
    catalogue_opening_schedule: 1,
    catalogue_opening_hours: 7,
    pricing_customer_group: 1,
    pricing_price_list: 1,
    pricing_price_row: 3,
    pricing_price_cell: 3,
    centre_settings: 1,
    booking_cancellation_policy: 1,
    booking_cancellation_tier: 1,
    sales_order: 5,
    sales_order_line: 5,
    sales_order_due_part: 5,
    booking: 5,
    booking_participant: 5,
    booking_event: 8,
    benefit_provider: 1,
    notification_outbox: 7,
    centre_company: 1,
    ledger_transaction: 8,
    product: 2,
    payment: 3,
    billing_document: 3,
  },
  skript: {
    centre_site: 1,
    pricing_customer_group: 1,
    centre_settings: 1,
    booking_cancellation_policy: 1,
    booking_cancellation_tier: 1,
    benefit_provider: 1,
  },
  zapad: {
    centre_site: 1,
    pricing_customer_group: 1,
    centre_settings: 1,
    booking_cancellation_policy: 1,
    booking_cancellation_tier: 1,
    benefit_provider: 1,
  },
  vychod: {
    centre_site: 1,
    catalogue_activity: 2,
    catalogue_resource: 5,
    catalogue_resource_activity: 5,
    catalogue_opening_schedule: 1,
    catalogue_opening_hours: 7,
    pricing_customer_group: 1,
    centre_settings: 1,
    booking_cancellation_policy: 1,
    booking_cancellation_tier: 1,
    benefit_provider: 1,
  },
}

/** A scan and an undo log who looked and what changed, and a re-seed leaves a log alone, as at any other centre. */
const LOGS: readonly string[] = ['audit_log_entry', 'audit_personal_data_access']

/** Centre modules design §13, plan T8. */
describe('The seed centre stena', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const server = () => app.getHttpServer() as Parameters<typeof request>[0]
  const onStena = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, STENA, fn)
  const reception = () => getAuthHeader('test-reception')
  const arrive = (qr: string) =>
    request(server()).post(ARRIVE).set(reception()).send({ qr, clientRequestId: randomUUID() }).expect(200)
  const today = () => todayIn(TZ, new Date())

  const countsAt = async (centreId: string): Promise<Record<string, number>> => {
    const counts: Record<string, number> = {}
    for (const [table, count] of Object.entries(SEED_COUNTERS)) {
      const n = await inCentre(db, centreId, (tx) => count(tx, centreId))
      if (n !== 0) counts[table] = n
    }
    return counts
  }
  const everyCount = async (): Promise<Record<string, Record<string, number>>> => {
    const all: Record<string, Record<string, number>> = {}
    for (const [slug, centreId] of Object.entries(CENTRE_IDS)) all[slug] = await countsAt(centreId)
    return all
  }
  const withoutLogs = (counts: Record<string, number>) =>
    Object.fromEntries(Object.entries(counts).filter(([table]) => !LOGS.includes(table)))

  /** Every holder's pass as a desk reads it, and what its ledger account holds. */
  const holdings = () =>
    onStena(async (tx) => {
      const passes = await tx.pass.findMany({
        where: { centreId: STENA },
        select: {
          id: true,
          holderProfileId: true,
          validUntil: true,
          product: { select: { name: true } },
          allowances: { select: { usesGranted: true, uses: { select: { kind: true, delta: true } } } },
        },
      })
      const rows = []
      for (const pass of passes) {
        const { _sum } = await tx.ledgerEntry.aggregate({
          where: { account: { passId: pass.id } },
          _sum: { amountMinor: true },
        })
        rows.push({
          holder: pass.holderProfileId,
          name: pass.product.name,
          validUntil: pass.validUntil?.toISOString() ?? null,
          uses: pass.allowances.map((allowance) => ({
            granted: allowance.usesGranted,
            kinds: allowance.uses.map(({ kind }) => kind).sort(),
            remaining: allowance.usesGranted + allowance.uses.reduce((sum, use) => sum + use.delta, 0),
          })),
          balanceMinor: Number(_sum.amountMinor),
        })
      }
      return rows.sort((a, b) => `${a.holder}${a.name}`.localeCompare(`${b.holder}${b.name}`))
    })
  const customerPass = async () => {
    const rows = await holdings()
    const [pass] = rows.filter((row) => row.holder === I.profiles.customer)
    if (!pass) throw new Error('test-customer holds a pass.')
    return pass
  }

  beforeAll(async () => {
    app = await createTestApp()
    db = ownerDb(app)
    freezeDate(NOW)
    await seedAll(db)
  })

  afterAll(async () => {
    jest.useRealTimers()
    await app.close()
  })

  it('leaves every count of every other centre as main has it', async () => {
    const { stena: _stena, ...others } = await everyCount()
    expect(others).toEqual(PINNED)
  })

  it('changes nothing on a second run, today included', async () => {
    const counts = await everyCount()
    const held = await holdings()
    const listed = (await request(server()).get(ENTRIES).set(reception()).expect(200)).body as unknown
    await seedAll(db)
    expect(await everyCount()).toEqual(counts)
    expect(await holdings()).toEqual(held)
    const again = (await request(server()).get(ENTRIES).set(reception()).expect(200)).body as { entries: unknown[] }
    expect(again.entries).toHaveLength(2)
    expect(strip(again)).toEqual(strip(listed))
  })

  it('has the flags, and offers exactly what they leave', async () => {
    const res = await request(server()).get(CONTEXT).expect(200)
    expect(res.body).toEqual(
      expect.objectContaining({
        id: STENA,
        slug: 'stena',
        name: 'Boulder Stěna',
        currency: 'CZK',
        defaultLanguage: 'cs',
        timezone: TZ,
        status: 'active',
        modules: {
          reservations: false,
          passes: true,
          vouchers: false,
          credit: false,
          onlinePayments: true,
          studentStatus: true,
          benefitCards: false,
          checkIn: true,
        },
        offers: {
          passes: true,
          memberships: true,
          vouchers: false,
          voucherCodes: false,
          discountCodes: false,
          racketSport: false,
          documentGroup: true,
        },
      }),
    )
  })

  it('shows nothing live on any module that is off, Kredit included', async () => {
    const res = await request(server())
      .get(MODULES)
      .set({ Host: platformHost, ...platformAdminToken() })
      .expect(200)
    const { modules } = res.body as { modules: { module: string; enabled: boolean; live: unknown[] }[] }
    expect(modules.filter(({ enabled }) => !enabled).map(({ module }) => module)).toEqual([
      'reservations',
      'vouchers',
      'credit',
      'benefitCards',
    ])
    expect(modules.filter(({ enabled }) => !enabled).flatMap(({ live }) => live)).toEqual([])
  })

  it('has two climbing services that take no booking, no court, no price list, and three products', async () => {
    const seen = await onStena(async (tx) => ({
      activities: await tx.activity.findMany({
        where: { centreId: STENA },
        orderBy: { sortOrder: 'asc' },
        select: { name: true, bookable: true, sportPreset: true },
      }),
      resources: await tx.resource.count({ where: { centreId: STENA } }),
      priceLists: await tx.priceList.count({ where: { centreId: STENA } }),
      products: await tx.product.findMany({
        where: { centreId: STENA },
        orderBy: { name: 'asc' },
        select: {
          name: true,
          kind: true,
          priceMinor: true,
          validityMonths: true,
          periodMonths: true,
          soldOnline: true,
          soldAtDesk: true,
          items: { select: { activityId: true, uses: true } },
        },
      }),
      refundTargets: await tx.cancellationPolicy.findMany({
        where: { centreId: STENA, archivedAt: null },
        select: { refundTarget: true },
      }),
      gateways: await tx.paymentGatewayAccount.findMany({
        where: { centreId: STENA, archivedAt: null },
        select: { merchantId: true, testMode: true },
      }),
      company: await tx.centreCompany.count({ where: { centreId: STENA } }),
      series: await tx.numberSeries.count({ where: { centreId: STENA } }),
    }))
    const activity = (name: string) => ({ name, bookable: false, sportPreset: 'climbing' })
    const product = { periodMonths: null, soldAtDesk: true, kind: 'pass' }
    expect(seen).toEqual({
      activities: [activity('Bouldering'), activity('Lezení na laně')],
      resources: 0,
      priceLists: 0,
      products: [
        {
          ...product,
          name: '1 vstup',
          priceMinor: 22_000,
          validityMonths: null,
          soldOnline: false,
          items: [{ activityId: I.activities.bouldering, uses: 1 }],
        },
        {
          ...product,
          name: '10 vstupů',
          priceMinor: 190_000,
          validityMonths: 6,
          soldOnline: true,
          items: [{ activityId: I.activities.bouldering, uses: 10 }],
        },
        {
          name: 'Měsíční členství',
          kind: 'membership',
          priceMinor: 149_000,
          validityMonths: null,
          periodMonths: 1,
          soldOnline: true,
          soldAtDesk: true,
          items: [],
        },
      ],
      refundTargets: [{ refundTarget: 'original_method' }],
      gateways: [{ merchantId: 'fake-merchant-2', testMode: true }],
      company: 1,
      series: 3,
    })
  })

  it('has test-customer with 7 of 10 left, the ledger behind them, and a verified student status', async () => {
    const pass = await customerPass()
    expect(pass).toEqual({
      holder: I.profiles.customer,
      name: '10 vstupů',
      validUntil: expect.any(String),
      uses: [{ granted: 10, kinds: ['desk_visit', 'desk_visit', 'desk_visit'], remaining: 7 }],
      balanceMinor: -7 * TEN_ENTRIES_USE_MINOR,
    })
    const account = await db.userAccount.findUniqueOrThrow({
      where: { keycloakSubject: TEST_IDENTITIES['test-customer'].subject },
      select: { id: true },
    })
    const status = await onStena(async (tx) => ({
      profile: await tx.customerProfile.findUniqueOrThrow({
        where: { id: I.profiles.customer },
        select: { userAccountId: true },
      }),
      groups: await tx.customerGroupMembership.findMany({
        where: { customerProfileId: I.profiles.customer, groupId: I.groups.students, revokedAt: null },
        select: { source: true, validUntil: true },
      }),
    }))
    expect(status.profile.userAccountId).toBe(account.id)
    expect(status.groups).toEqual([
      { source: 'desk_verified', validUntil: new Date(`${addDays(today(), 200)}T00:00:00.000Z`) },
    ])
  })

  it('makes test-reception and test-centre-admin staff here', async () => {
    const staff = await onStena((tx) =>
      tx.staffMember.findMany({
        where: { centreId: STENA },
        select: { role: true, userAccount: { select: { email: true } } },
        orderBy: { role: 'asc' },
      }),
    )
    expect(staff.map(({ role, userAccount }) => [role, userAccount.email]).sort()).toEqual([
      ['centre_admin', TEST_IDENTITIES['test-centre-admin'].email],
      ['reception', TEST_IDENTITIES['test-reception'].email],
    ])
  })

  it("lists two earlier entries on today's list, one from a pass and one on a membership", async () => {
    const res = await request(server()).get(ENTRIES).set(reception()).expect(200)
    const body = res.body as { date: string; total: number; entries: Record<string, unknown>[] }
    expect(body.date).toBe(today())
    expect(body.total).toBe(2)
    expect(body.entries).toEqual([
      expect.objectContaining({
        customerProfileId: I.profiles.karolina,
        firstName: 'Karolína',
        lastName: 'Veselá',
        membershipName: 'Měsíční členství',
        passName: null,
        at: new Date(Date.parse(NOW) - 40 * 60_000).toISOString(),
      }),
      expect.objectContaining({
        customerProfileId: I.profiles.ondrej,
        firstName: 'Ondřej',
        lastName: 'Malý',
        passName: '10 vstupů',
        activityName: 'Bouldering',
        remaining: 9,
        granted: 10,
        at: new Date(Date.parse(NOW) - 95 * 60_000).toISOString(),
      }),
    ])
  })

  it('answers a scan of Hana Nová with a choice, her membership first', async () => {
    const res = await arrive(STENA_ENTRY_CODES.hana)
    const body = res.body as { outcome: string; options: Record<string, unknown>[] }
    expect(body.outcome).toBe('choose')
    expect(body.options).toEqual([
      expect.objectContaining({ kind: 'membership', name: 'Měsíční členství' }),
      expect.objectContaining({
        kind: 'pass',
        name: '10 vstupů',
        activityName: 'Bouldering',
        available: 10,
        granted: 10,
        validUntil: addDays(today(), 5),
      }),
    ])
  })

  it('answers a scan of the third profile with nothing, and the pass that ended', async () => {
    const res = await arrive(STENA_ENTRY_CODES.filip)
    expect(res.body).toEqual(
      expect.objectContaining({
        outcome: 'nothing',
        options: [],
        endedPassName: '10 vstupů',
        endedOn: addDays(today(), -10),
      }),
    )
  })

  it('answers a scan of someone already on the list with "already today"', async () => {
    const res = await arrive(STENA_ENTRY_CODES.ondrej)
    expect(res.body).toEqual(expect.objectContaining({ outcome: 'already_today' }))
  })

  it('gives back a scan, an undo of a seeded entry and a scan of a membership on a re-seed', async () => {
    const counts = await countsAt(STENA)
    const held = await holdings()

    const scan = await arrive(STENA_ENTRY_CODES.customer)
    const entered = scan.body as { outcome: string; entry: { id: string; remaining: number } }
    expect(entered.outcome).toBe('entered')
    expect(entered.entry.remaining).toBe(6)
    expect((await customerPass()).balanceMinor).toBe(-6 * TEN_ENTRIES_USE_MINOR)

    const list = (await request(server()).get(ENTRIES).set(reception()).expect(200)).body as {
      entries: { id: string; customerProfileId: string }[]
    }
    const seeded = list.entries.find((row) => row.customerProfileId === I.profiles.ondrej)
    await request(server())
      .post(`${ENTRIES}/${seeded?.id ?? ''}/${UNDO_ENTRY_PATH}`)
      .set(reception())
      .expect(200)
    expect(await holdings()).not.toEqual(held)

    await seedAll(db)
    expect(withoutLogs(await countsAt(STENA))).toEqual(withoutLogs(counts))
    expect(await holdings()).toEqual(held)
    const again = (await request(server()).get(ENTRIES).set(reception()).expect(200)).body as { total: number }
    expect(again.total).toBe(2)
  })
})

/** Today's list without what a re-seed writes anew: a row's id. */
function strip(body: unknown): unknown {
  const { entries, ...rest } = body as { entries: Record<string, unknown>[] }
  return { ...rest, entries: entries.map(({ id: _id, ...row }) => row) }
}
