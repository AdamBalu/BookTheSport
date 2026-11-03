import { randomBytes, randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { addDays, fromLocalDate, todayIn } from '../../src/catalogue/availability/local-time'
import { CUSTOMERS_TAG, ENTRY_CODE_PATH, ME_TAG } from '../../src/customer/config'
import { ANONYMISE_PATH, CUSTOMER_PARAM, ME_DATA_EXPORT_PATH } from '../../src/customer-data/config'
import { CustomLogger } from '../../src/logging/logger.service'
import {
  ADJUST_PATH,
  ARRIVE_PATH,
  DRAW_PATH,
  RECEPTION_ENTRIES_PATH,
  RECEPTION_PASSES_PATH,
  UNDO_ENTRY_PATH,
} from '../../src/products/config'
import { EntryRowDto } from '../../src/products/entries/entries.dto'
import { entryOptionsOf, EntryPass } from '../../src/products/entries/entry-options'
import { membership as groupMembership } from '../booking/check-in-fixtures'
import { deskProfile } from '../customer-desk/card-fixtures'
import { jihStaffId } from '../customer-desk/desk-fixtures'
import { CUSTOMER, JIH, productDeskFixtures, SEVER } from '../payments/product-desk-fixtures'
import { anonymiseProfile } from '../utils/anonymised.utils'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, setCentreModules } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { constraintAssertions } from '../utils/constraint.utils'
import { expectForeignCentre404, expectSignedIn, expectStaffProtected } from '../utils/security.utils'

const TZ = 'Europe/Prague'
const NIL = '00000000-0000-4000-8000-000000000000'
const BASE = centreUrl('jih', `/${RECEPTION_ENTRIES_PATH}`)
const ARRIVE = `${BASE}/${ARRIVE_PATH}`
const undoUrl = (id: string) => `${BASE}/${id}/${UNDO_ENTRY_PATH}`
const passUrl = (id: string, path: string) => centreUrl('jih', `/${RECEPTION_PASSES_PATH}/${id}/${path}`)
const token = () => randomBytes(32).toString('base64url')
const today = () => todayIn(TZ, new Date())

const NOT_FOUND = { statusCode: 404, code: 'NOT_FOUND', message: expect.any(String) }

/** Centre modules design §6, §10, §16, plan T6: an entry with no booking, at a centre with Rezervace off. */
describe('EntriesController', () => {
  let f: Awaited<ReturnType<typeof productDeskFixtures>>
  let names = 0
  let sauna: string
  let staffId: string
  let students: string
  const constraints = constraintAssertions(() => f.db, JIH)

  const server = () => f.app.getHttpServer() as Parameters<typeof request>[0]
  const staff = () => getAuthHeader('test-reception')
  const arrive = (body: object) =>
    request(server())
      .post(ARRIVE)
      .set(staff())
      .send({ clientRequestId: randomUUID(), ...body })
  const take = (body: object) =>
    request(server())
      .post(BASE)
      .set(staff())
      .send({ clientRequestId: randomUUID(), via: 'scan', ...body })
  const undo = (id: string) => request(server()).post(undoUrl(id)).set(staff())
  const list = () => request(server()).get(BASE).set(staff())

  const nonBookable = (name: string) =>
    f.onJih(async (tx) => {
      const { id } = await tx.activity.create({
        data: {
          centreId: JIH,
          name,
          sortOrder: 90,
          slotMinutes: 30,
          minMinutes: 30,
          maxMinutes: 60,
          offeredMinutes: [30],
          horizonDays: 14,
          bookable: false,
        },
        select: { id: true },
      })
      return id
    })

  /** A customer with an entry code and the fixed name the assertions read back. */
  const customer = async () => {
    names += 1
    const code = token()
    const firstName = 'Hana'
    const lastName = `Nová ${String(names)}`
    const id = await f.onJih(async (tx) => {
      const profileId = await deskProfile(tx, { firstName, lastName, phoneE164: null })
      await tx.customerProfile.update({ where: { id: profileId }, data: { entryToken: code } })
      return profileId
    })
    return { id, code, firstName, lastName }
  }
  type Customer = Awaited<ReturnType<typeof customer>>

  /** A pass sold at the desk: 10 entries at 1 000 Kč by default, valid for 6 months. */
  const passOf = async (
    profileId: string,
    data: {
      name?: string
      uses?: number
      priceMinor?: number
      validityMonths?: number | null
      activityId?: string
    } = {},
  ) => {
    const uses = data.uses ?? 10
    const product = await f.onJih((tx) =>
      tx.product.create({
        data: {
          centreId: JIH,
          updatedBy: 'seed',
          soldOnline: true,
          soldAtDesk: true,
          kind: 'pass',
          name: data.name ?? '10 vstupů',
          priceMinor: data.priceMinor ?? 100_000,
          vatRateBp: 2100,
          validityMonths: data.validityMonths === undefined ? 6 : data.validityMonths,
          items: { create: [{ activityId: data.activityId ?? sauna, uses, minutesPerUse: 30 }] },
        },
      }),
    )
    const res = await f.sell(product, { customerId: profileId }).expect(201)
    const pass = res.body.pass as { id: string; validUntil: string | null; allowances: { id: string }[] }
    const [allowance] = pass.allowances
    if (!allowance) throw new Error('A sold pass has its allowance.')
    return { passId: pass.id, allowanceId: allowance.id, validUntil: pass.validUntil }
  }

  const membershipOf = async (profileId: string) => {
    const product = await f.membership({ name: 'Členství roční' })
    const res = await f.sell(product, { customerId: profileId }).expect(201)
    const membershipId: string = res.body.membership.id
    const { endsOn } = await f.onJih((tx) =>
      tx.membership.findUniqueOrThrow({ where: { id: membershipId }, select: { endsOn: true } }),
    )
    return { membershipId, endsOn: endsOn.toISOString().slice(0, 10) }
  }

  const drawn = (passId: string, allowanceId: string, uses: number) =>
    request(server())
      .post(passUrl(passId, DRAW_PATH))
      .set(staff())
      .send({ allowanceId, uses, clientRequestId: randomUUID() })
      .expect(200)

  const attendanceOf = (profileId: string) =>
    f.onJih((tx) =>
      tx.attendance.findMany({
        where: { person: { customerProfileId: profileId } },
        orderBy: { checkedInAt: 'asc' },
      }),
    )
  const usesOf = (allowanceId: string) =>
    f.onJih((tx) =>
      tx.passUse.findMany({
        where: { allowanceId },
        orderBy: { id: 'asc' },
        select: { kind: true, delta: true, reason: true, bookingId: true, actorKind: true, actorStaffId: true },
      }),
    )
  const settlementsOf = (passId: string) =>
    f.onJih(async (tx) => {
      const rows = await tx.ledgerEntry.findMany({
        where: { account: { passId }, transaction: { kind: 'pass_settlement' } },
        orderBy: { id: 'asc' },
        select: { amountMinor: true },
      })
      return rows.map((row) => Number(row.amountMinor))
    })
  /** Nothing else on the desk's list: every suite below reads it from a clean day. */
  const clearEntries = () =>
    f.onJih((tx) => tx.attendance.updateMany({ where: { bookingId: null }, data: { deletedAt: new Date() } }))

  const passOption = (
    pass: { passId: string; allowanceId: string; validUntil: string | null },
    available: number,
    granted = 10,
    name = '10 vstupů',
  ) => ({
    kind: 'pass',
    passId: pass.passId,
    allowanceId: pass.allowanceId,
    membershipId: null,
    name,
    activityName: 'Boulder',
    available,
    granted,
    validUntil: pass.validUntil,
  })
  const membershipOption = (held: { membershipId: string; endsOn: string }) => ({
    kind: 'membership',
    passId: null,
    allowanceId: null,
    membershipId: held.membershipId,
    name: 'Členství roční',
    activityName: null,
    available: null,
    granted: null,
    validUntil: held.endsOn,
  })
  const viewOf = (who: Customer, fields: Record<string, unknown> & { outcome: string }) => ({
    customerProfileId: who.id,
    firstName: who.firstName,
    lastName: who.lastName,
    blocked: false,
    options: [],
    entry: null,
    lastEntryAt: null,
    endedPassName: null,
    endedOn: null,
    notes: [],
    ...fields,
  })
  const rowOf = (who: Customer, fields: Record<string, unknown>) => ({
    id: expect.any(String),
    at: expect.any(String),
    customerProfileId: who.id,
    firstName: who.firstName,
    lastName: who.lastName,
    passName: null,
    activityName: null,
    membershipName: null,
    remaining: null,
    granted: null,
    via: 'scan',
    undoable: true,
    ...fields,
  })

  beforeAll(async () => {
    f = await productDeskFixtures()
    sauna = await nonBookable('Boulder')
    staffId = await jihStaffId(f.db, 'test-reception')
    students = await f.onJih(async (tx) => {
      const { id } = await tx.customerGroup.create({
        data: {
          centreId: JIH,
          name: 'Studenti',
          sortOrder: 50,
          joinRule: 'desk_verified',
          validityKind: 'document',
          updatedBy: 'seed',
        },
        select: { id: true },
      })
      return id
    })
    await setCentreModules(f.app, f.db, JIH, { moduleReservations: false, moduleBenefitCards: false })
  })

  afterAll(async () => {
    await f.close()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  describe('entryOptionsOf', () => {
    const TODAY = '2026-11-10'
    const allowance = (data: Partial<EntryPass['allowances'][number]> = {}) => ({
      id: 'a1',
      activityName: 'Boulder',
      bookable: false,
      available: 5,
      granted: 10,
      ...data,
    })
    const pass = (data: Partial<EntryPass> = {}): EntryPass => ({
      id: 'p1',
      name: 'Pass',
      validFrom: '2026-01-01',
      validUntil: '2026-12-31',
      voided: false,
      allowances: [allowance()],
      ...data,
    })
    const member = { id: 'm1', name: 'Členství', startsOn: '2026-01-01', endsOn: '2027-01-01', voided: false }
    const ids = (passes: EntryPass[], memberships = [] as (typeof member)[], reservations = true) =>
      entryOptionsOf({ memberships, passes }, TODAY, { reservations }).map(
        (option) => option.membershipId ?? `${option.passId}/${option.allowanceId}`,
      )

    it('orders a membership first, a sooner end, an open end last, fewer left, then ids', () => {
      expect(
        ids(
          [
            pass({ id: 'open', validUntil: null }),
            pass({ id: 'later', validUntil: '2027-06-01' }),
            pass({ id: 'soon-more', validUntil: '2026-12-01', allowances: [allowance({ available: 7 })] }),
            pass({ id: 'soon-fewer', validUntil: '2026-12-01', allowances: [allowance({ available: 2 })] }),
            pass({ id: 'tie-b', validUntil: '2026-12-15' }),
            pass({
              id: 'tie-a',
              validUntil: '2026-12-15',
              allowances: [allowance({ id: 'a2' }), allowance({ id: 'a1' })],
            }),
          ],
          [member],
        ),
      ).toEqual(['m1', 'soon-fewer/a1', 'soon-more/a1', 'tie-a/a1', 'tie-a/a2', 'tie-b/a1', 'later/a1', 'open/a1'])
    })

    it('leaves out what is voided, ended, not yet valid, used up or reserved', () => {
      expect(
        ids(
          [
            pass({ id: 'voided', voided: true }),
            pass({ id: 'ended', validUntil: '2026-11-09' }),
            pass({ id: 'future', validFrom: '2026-11-11' }),
            pass({ id: 'empty', allowances: [allowance({ available: 0 })] }),
            pass({ id: 'last-day', validUntil: TODAY }),
          ],
          [
            { ...member, id: 'voided', voided: true },
            { ...member, id: 'ended', endsOn: '2026-11-09' },
            { ...member, id: 'future', startsOn: '2026-11-11' },
            { ...member, id: 'last-day', endsOn: TODAY },
          ],
        ),
      ).toEqual(['last-day', 'last-day/a1'])
    })

    it('takes a bookable service only with Rezervace off', () => {
      const bookable = [pass({ allowances: [allowance({ bookable: true })] })]
      expect(ids(bookable, [], true)).toEqual([])
      expect(ids(bookable, [], false)).toEqual(['p1/a1'])
    })
  })

  describe('one thing to take', () => {
    it('takes one entry on a scan: the use, the posting, the attendance, the audit and the view', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      await drawn(pass.passId, pass.allowanceId, 3)
      const before = await f.balanceOf({ passId: pass.passId })
      const res = await arrive({ qr: who.code }).expect(200)
      expect(res.headers['cache-control']).toContain('no-store')
      expect(res.body).toEqual(
        viewOf(who, {
          outcome: 'entered',
          options: [passOption(pass, 6)],
          entry: rowOf(who, { passName: '10 vstupů', activityName: 'Boulder', remaining: 6, granted: 10 }),
        }),
      )
      const uses = await usesOf(pass.allowanceId)
      expect(uses[uses.length - 1]).toEqual({
        kind: 'desk_visit',
        delta: -1,
        reason: null,
        bookingId: null,
        actorKind: 'staff',
        actorStaffId: staffId,
      })
      expect(uses).toHaveLength(2)
      expect(await settlementsOf(pass.passId)).toEqual([30_000, 10_000])
      expect(await f.balanceOf({ passId: pass.passId })).toBe(before + 10_000)
      const [entry] = await attendanceOf(who.id)
      expect(entry).toMatchObject({
        bookingId: null,
        method: 'desk_scan',
        staffId,
        kioskId: null,
        activityId: sauna,
        membershipId: null,
        day: fromLocalDate(today()),
      })
      const [use] = await f.onJih((tx) =>
        tx.passUse.findMany({ where: { allowanceId: pass.allowanceId }, orderBy: { id: 'desc' }, take: 1 }),
      )
      expect(entry?.passUseId).toBe(use?.uid)
      const audit = await f.onJih((tx) =>
        tx.auditLogEntry.findMany({
          where: { entityType: 'Pass', entityId: pass.passId },
          orderBy: { createdAt: 'desc' },
        }),
      )
      expect(audit[0]?.newValues).toEqual({
        remaining: 6,
        action: 'drawn',
        allowanceId: pass.allowanceId,
        uses: -1,
        customerProfileId: who.id,
      })
      const views = await f.onJih((tx) =>
        tx.personalDataAccess.findMany({ where: { customerProfileId: who.id, kind: 'entry_view' } }),
      )
      expect(views).toHaveLength(1)
    })

    it('counts the entry on the centre-local day at 23:30 UTC', async () => {
      freezeDate('2026-11-10T23:30:00.000Z')
      const who = await customer()
      const pass = await passOf(who.id)
      const res = await arrive({ qr: who.code }).expect(200)
      expect(res.body.outcome).toBe('entered')
      const [entry] = await attendanceOf(who.id)
      expect(entry?.day).toEqual(fromLocalDate('2026-11-11'))
      expect(pass.passId).toEqual(expect.any(String))
      const day = await list().expect(200)
      expect(day.body.date).toBe('2026-11-11')
      expect(day.body.entries.map((row: EntryRowDto) => row.customerProfileId)).toContain(who.id)
    })

    it('asks on a second scan the same day, writes nothing, and takes another when told to', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      await arrive({ qr: who.code }).expect(200)
      const [first] = await attendanceOf(who.id)
      const again = await arrive({ qr: who.code }).expect(200)
      expect(again.body).toEqual(
        viewOf(who, {
          outcome: 'already_today',
          options: [passOption(pass, 9)],
          lastEntryAt: first?.checkedInAt.toISOString() ?? '',
        }),
      )
      expect(await attendanceOf(who.id)).toHaveLength(1)
      const taken = await take({ customerProfileId: who.id, ...pick(pass), allowSecond: true }).expect(200)
      expect(taken.body.outcome).toBe('entered')
      expect(taken.body.entry.remaining).toBe(8)
      expect(await attendanceOf(who.id)).toHaveLength(2)
    })

    it('asks a desk that did not know of today\u2019s entry, and writes nothing (decision 14)', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      await arrive({ qr: who.code }).expect(200)
      const [first] = await attendanceOf(who.id)

      const refused = await take({ customerProfileId: who.id, ...pick(pass) }).expect(409)

      expect(refused.body).toEqual({
        statusCode: 409,
        code: 'CONFLICT',
        message: 'This customer already has an entry today.',
        details: [first?.checkedInAt.toISOString()],
      })
      expect(await attendanceOf(who.id)).toHaveLength(1)
      expect(await usesOf(pass.allowanceId)).toHaveLength(1)
      expect(await settlementsOf(pass.passId)).toEqual([10_000])
      // What the desk reads next: the panel it already shows for a second entry.
      const asked = await arrive({ customerProfileId: who.id }).expect(200)
      expect(asked.body.outcome).toBe('already_today')
      expect(asked.body.lastEntryAt).toBe(first?.checkedInAt.toISOString())
    })

    it('two desks with one panel open write one entry; the other is asked', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      const both = { customerProfileId: who.id, ...pick(pass) }
      const answers = await Promise.all([take(both), take(both)])
      expect(answers.map((res) => res.status).sort()).toEqual([200, 409])
      expect(await attendanceOf(who.id)).toHaveLength(1)
      expect(await usesOf(pass.allowanceId)).toHaveLength(1)
      expect(await settlementsOf(pass.passId)).toEqual([10_000])
    })

    it('a replay still answers the entry it wrote, whatever else happened today', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      const body = { customerProfileId: who.id, ...pick(pass), clientRequestId: randomUUID() }
      const taken = await take(body).expect(200)
      expect((await take(body).expect(200)).body).toEqual(taken.body)
      expect(await attendanceOf(who.id)).toHaveLength(1)
    })

    it('an entry undone is no entry today: the next take needs no asking', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      const taken = await take({ customerProfileId: who.id, ...pick(pass) }).expect(200)
      await undo(taken.body.entry.id).expect(200)
      const again = await take({ customerProfileId: who.id, ...pick(pass) }).expect(200)
      expect(again.body.outcome).toBe('entered')
    })

    it('asks over a membership as over a pass', async () => {
      const who = await customer()
      const { membershipId } = await membershipOf(who.id)
      await take({ customerProfileId: who.id, membershipId }).expect(200)
      await take({ customerProfileId: who.id, membershipId }).expect(409)
      expect(await attendanceOf(who.id)).toHaveLength(1)
      await take({ customerProfileId: who.id, membershipId, allowSecond: true }).expect(200)
      expect(await attendanceOf(who.id)).toHaveLength(2)
    })

    it('refuses anything but a boolean as allowSecond', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      const res = await take({ customerProfileId: who.id, ...pick(pass), allowSecond: 'yes' }).expect(400)
      expect(res.body.code).toBe('VALIDATION_FAILED')
    })

    it('answers a replay with the same entry and writes one', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      const clientRequestId = randomUUID()
      const first = await arrive({ qr: who.code, clientRequestId }).expect(200)
      const second = await arrive({ qr: who.code, clientRequestId }).expect(200)
      expect(second.body).toEqual(first.body)
      expect(await attendanceOf(who.id)).toHaveLength(1)
      expect(await usesOf(pass.allowanceId)).toHaveLength(1)

      const takeId = randomUUID()
      const body = { customerProfileId: who.id, ...pick(pass), clientRequestId: takeId, allowSecond: true }
      const taken = await take(body).expect(200)
      expect((await take(body).expect(200)).body).toEqual(taken.body)
      expect(await usesOf(pass.allowanceId)).toHaveLength(2)

      await undo(taken.body.entry.id).expect(200)
      const afterUndo = await take(body).expect(200)
      expect(afterUndo.body.outcome).toBe('undone')
      expect(await usesOf(pass.allowanceId)).toHaveLength(3)
    })

    it('writes one entry when two desks scan together', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      const answers = await Promise.all([arrive({ qr: who.code }), arrive({ qr: who.code })])
      expect(answers.map((res) => res.status)).toEqual([200, 200])
      expect(answers.map((res) => res.body.outcome).sort()).toEqual(['already_today', 'entered'])
      expect(await attendanceOf(who.id)).toHaveLength(1)
      expect(await usesOf(pass.allowanceId)).toHaveLength(1)
      expect(await settlementsOf(pass.passId)).toEqual([10_000])
    })

    it('draws the membership nothing: attendance only', async () => {
      const who = await customer()
      const held = await membershipOf(who.id)
      const res = await arrive({ qr: who.code }).expect(200)
      expect(res.body).toEqual(
        viewOf(who, {
          outcome: 'entered',
          options: [membershipOption(held)],
          entry: rowOf(who, { membershipName: 'Členství roční' }),
        }),
      )
      const [entry] = await attendanceOf(who.id)
      expect(entry).toMatchObject({
        membershipId: held.membershipId,
        passUseId: null,
        activityId: null,
        method: 'desk_scan',
      })
      const uses = await f.onJih((tx) =>
        tx.passUse.count({ where: { allowance: { pass: { holderProfileId: who.id } } } }),
      )
      expect(uses).toBe(0)
    })
  })

  describe('a membership with free hours', () => {
    it('enters on the membership: its free hours are no second option, and can not be named', async () => {
      const who = await customer()
      const product = await f.membership({
        name: 'Členství roční',
        freeTimeActivityId: sauna,
        freeMinutesPerPeriod: 60,
      })
      const sold = await f.sell(product, { customerId: who.id }).expect(201)
      const membershipId: string = sold.body.membership.id
      const free = await f.onJih((tx) =>
        tx.pass.findFirstOrThrow({
          where: { membershipId },
          select: { id: true, allowances: { select: { id: true } } },
        }),
      )
      const res = await arrive({ qr: who.code }).expect(200)
      expect(res.body.outcome).toBe('entered')
      expect(res.body.entry.membershipName).toBe('Členství roční')
      expect(res.body.options.map((option: { kind: string }) => option.kind)).toEqual(['membership'])
      const refused = await take({
        customerProfileId: who.id,
        passId: free.id,
        allowanceId: free.allowances[0]?.id,
        allowSecond: true,
      }).expect(409)
      expect(refused.body.code).toBe('PASS_NOT_APPLICABLE')
    })
  })

  describe('anything else asks', () => {
    it('lists two passes in order, writes nothing, and draws the one taken', async () => {
      const who = await customer()
      const later = await passOf(who.id, { name: 'Roční', validityMonths: 12 })
      const sooner = await passOf(who.id, { name: 'Půlroční', validityMonths: 6 })
      const res = await arrive({ qr: who.code }).expect(200)
      expect(res.body).toEqual(
        viewOf(who, {
          outcome: 'choose',
          options: [passOption(sooner, 10, 10, 'Půlroční'), passOption(later, 10, 10, 'Roční')],
        }),
      )
      expect(await attendanceOf(who.id)).toEqual([])
      const taken = await take({ customerProfileId: who.id, ...pick(later) }).expect(200)
      expect(taken.body.entry).toEqual(
        rowOf(who, { passName: 'Roční', activityName: 'Boulder', remaining: 9, granted: 10 }),
      )
      expect(await usesOf(sooner.allowanceId)).toEqual([])
      expect(await usesOf(later.allowanceId)).toHaveLength(1)
    })

    it('puts a membership first beside a pass', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      const held = await membershipOf(who.id)
      const res = await arrive({ qr: who.code }).expect(200)
      expect(res.body.outcome).toBe('choose')
      expect(res.body.options).toEqual([membershipOption(held), passOption(pass, 10)])
      const taken = await take({ customerProfileId: who.id, membershipId: held.membershipId, via: 'manual' }).expect(
        200,
      )
      expect(taken.body.entry).toEqual(rowOf(who, { membershipName: 'Členství roční', via: 'manual' }))
      const [entry] = await attendanceOf(who.id)
      expect(entry?.method).toBe('desk_manual')
    })

    it('asks when picked by name even with one option, and records it as manual', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      const res = await arrive({ customerProfileId: who.id }).expect(200)
      expect(res.body).toEqual(viewOf(who, { outcome: 'choose', options: [passOption(pass, 10)] }))
      expect(await attendanceOf(who.id)).toEqual([])
      const taken = await take({ customerProfileId: who.id, ...pick(pass), via: 'manual' }).expect(200)
      expect(taken.body.entry.via).toBe('manual')
      const [entry] = await attendanceOf(who.id)
      expect(entry?.method).toBe('desk_manual')
    })

    it('names the last ended pass when there is nothing to take', async () => {
      const who = await customer()
      expect((await arrive({ qr: who.code }).expect(200)).body).toEqual(viewOf(who, { outcome: 'nothing' }))
      const older = await passOf(who.id, { name: 'Starší' })
      const newer = await passOf(who.id, { name: 'Novější' })
      const voided = await passOf(who.id, { name: 'Vrácená' })
      const ended = addDays(today(), -1)
      await f.onJih(async (tx) => {
        await tx.pass.update({
          where: { id: older.passId },
          data: { validFrom: fromLocalDate(addDays(today(), -90)), validUntil: fromLocalDate(addDays(today(), -30)) },
        })
        await tx.pass.update({
          where: { id: newer.passId },
          data: { validFrom: fromLocalDate(addDays(today(), -90)), validUntil: fromLocalDate(ended) },
        })
        await tx.pass.update({ where: { id: voided.passId }, data: { voidedAt: new Date() } })
      })
      expect((await arrive({ qr: who.code }).expect(200)).body).toEqual(
        viewOf(who, { outcome: 'nothing', endedPassName: 'Novější', endedOn: ended }),
      )
    })

    it('asks about a blocked customer, even from a scan', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      await f.onJih((tx) =>
        tx.customerProfile.update({
          where: { id: who.id },
          data: { blockedAt: new Date(), blockReason: 'Dluh', blockedByStaffId: staffId },
        }),
      )
      const res = await arrive({ qr: who.code }).expect(200)
      expect(res.body).toEqual(viewOf(who, { outcome: 'choose', blocked: true, options: [passOption(pass, 10)] }))
      expect(await attendanceOf(who.id)).toEqual([])
    })
  })

  describe('who a code means', () => {
    it('answers a merged profile with its survivor', async () => {
      const survivor = await customer()
      const duplicate = await customer()
      const held = await passOf(duplicate.id)
      await f.onJih((tx) =>
        tx.customerProfile.update({
          where: { id: duplicate.id },
          data: { mergedIntoId: survivor.id, mergedAt: new Date() },
        }),
      )
      const res = await arrive({ qr: duplicate.code }).expect(200)
      expect(res.body.customerProfileId).toBe(survivor.id)
      expect(res.body.outcome).toBe('entered')
      expect(res.body.entry.remaining).toBe(9)
      expect(await usesOf(held.allowanceId)).toHaveLength(1)
      expect(await attendanceOf(survivor.id)).toHaveLength(1)
      const again = await arrive({ customerProfileId: duplicate.id }).expect(200)
      expect(again.body.outcome).toBe('already_today')
    })

    it('answers an unknown, a foreign and an anonymised code with the same 404', async () => {
      const gone = await customer()
      await f.onJih((tx) => anonymiseProfile(tx, gone.id, new Date()))
      const foreign = token()
      await inCentre(f.db, SEVER, async (tx) => {
        const profile = await tx.customerProfile.create({
          data: { centreId: SEVER, language: 'en', entryToken: foreign },
          select: { id: true },
        })
        await tx.person.create({
          data: { centreId: SEVER, customerProfileId: profile.id, firstName: 'Cudzia', lastName: 'Osoba' },
        })
      })
      for (const body of [
        { qr: token() },
        { qr: foreign },
        { qr: gone.code },
        { customerProfileId: gone.id },
        { customerProfileId: NIL },
      ]) {
        const res = await arrive(body).expect(404)
        expect(res.body).toEqual(NOT_FOUND)
      }
    })

    it('forgets the code on erasure', async () => {
      const who = await customer()
      await request(server())
        .post(centreUrl('jih', `/${CUSTOMERS_TAG}/${ANONYMISE_PATH.replace(`:${CUSTOMER_PARAM}`, who.id)}`))
        .set(getAuthHeader('test-centre-admin'))
        .send({ acceptDebt: false })
        .expect(200)
      const row = await f.onJih((tx) =>
        tx.customerProfile.findUniqueOrThrow({
          where: { id: who.id },
          select: { entryToken: true, anonymisedAt: true },
        }),
      )
      expect(row).toEqual({ entryToken: null, anonymisedAt: expect.any(Date) })
      expect((await arrive({ qr: who.code }).expect(404)).body).toEqual(NOT_FOUND)
    })
  })

  describe('undo', () => {
    it('gives the use and its value back, drops the row from the list, and only once', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      await drawn(pass.passId, pass.allowanceId, 3)
      const before = await f.balanceOf({ passId: pass.passId })
      const { body } = await arrive({ qr: who.code }).expect(200)
      expect(body.entry.remaining).toBe(6)
      const res = await undo(body.entry.id).expect(200)
      expect(res.body).toEqual(
        viewOf(who, {
          outcome: 'undone',
          options: [passOption(pass, 7)],
          entry: rowOf(who, {
            id: body.entry.id,
            passName: '10 vstupů',
            activityName: 'Boulder',
            remaining: 7,
            granted: 10,
            undoable: false,
          }),
        }),
      )
      const uses = await usesOf(pass.allowanceId)
      expect(uses[uses.length - 1]).toEqual({
        kind: 'adjustment',
        delta: 1,
        reason: 'recording_error',
        bookingId: null,
        actorKind: 'staff',
        actorStaffId: staffId,
      })
      expect(await f.balanceOf({ passId: pass.passId })).toBe(before)
      expect(await attendanceOf(who.id)).toEqual([])
      const row = await f.onJih((tx) =>
        tx.attendance.findFirstOrThrow({
          where: { id: body.entry.id, deletedAt: { not: null } },
          select: { updatedBy: true },
        }),
      )
      expect(row.updatedBy).toEqual(expect.any(String))
      const day = await list().expect(200)
      expect(day.body.entries.map((entry: EntryRowDto) => entry.id)).not.toContain(body.entry.id)
      const second = await undo(body.entry.id).expect(409)
      expect(second.body).toEqual({
        statusCode: 409,
        code: 'ENTRY_NOT_UNDOABLE',
        message: 'This entry has already been undone.',
        details: ['undone'],
      })
      expect((await arrive({ qr: who.code }).expect(200)).body.outcome).toBe('entered')
    })

    it('returns what the last use took, a price that does not divide included', async () => {
      const who = await customer()
      const pass = await passOf(who.id, { uses: 3, priceMinor: 100_000 })
      await drawn(pass.passId, pass.allowanceId, 2)
      const before = await f.balanceOf({ passId: pass.passId })
      expect(before).toBe(-33_334)
      const { body } = await arrive({ qr: who.code }).expect(200)
      expect(body.entry.remaining).toBe(0)
      expect(await f.balanceOf({ passId: pass.passId })).toBe(0)
      await undo(body.entry.id).expect(200)
      expect(await f.balanceOf({ passId: pass.passId })).toBe(before)
      const ledger = await f.onJih(async (tx) => {
        const { _sum } = await tx.ledgerEntry.aggregate({
          where: { transaction: { kind: 'pass_settlement', entries: { some: { account: { passId: pass.passId } } } } },
          _sum: { amountMinor: true },
        })
        return Number(_sum.amountMinor ?? 0n)
      })
      expect(ledger).toBe(0)
      const again = await arrive({ customerProfileId: who.id }).expect(200)
      expect(again.body.outcome).toBe('choose')
      await take({ customerProfileId: who.id, ...pick(pass) }).expect(200)
      expect(await f.balanceOf({ passId: pass.passId })).toBe(0)
    })

    it('returns a use taken in the middle at its own value, even with the pass at 0', async () => {
      const who = await customer()
      const pass = await passOf(who.id, { uses: 3, priceMinor: 100_000 })
      const { body: first } = await arrive({ qr: who.code }).expect(200)
      await take({ customerProfileId: who.id, ...pick(pass), allowSecond: true }).expect(200)
      await take({ customerProfileId: who.id, ...pick(pass), allowSecond: true }).expect(200)
      expect(await f.balanceOf({ passId: pass.passId })).toBe(0)
      await undo(first.entry.id).expect(200)
      expect(await f.balanceOf({ passId: pass.passId })).toBe(-33_333)
    })

    it('refuses after the day is over, and an admin still has the correction', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      const { body } = await arrive({ qr: who.code }).expect(200)
      await f.onJih((tx) =>
        tx.attendance.update({
          where: { id: body.entry.id },
          data: { day: fromLocalDate(addDays(today(), -1)) },
        }),
      )
      const res = await undo(body.entry.id).expect(409)
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'ENTRY_NOT_UNDOABLE',
        message: 'An entry can be undone only on its own day.',
        details: ['day_over'],
      })
      await request(server())
        .post(passUrl(pass.passId, ADJUST_PATH))
        .set(getAuthHeader('test-centre-admin'))
        .send({ allowanceId: pass.allowanceId, delta: 1, reason: 'recording_error', clientRequestId: randomUUID() })
        .expect(200)
      expect(await f.balanceOf({ passId: pass.passId })).toBe(-100_000)
    })

    it('undoes a membership entry with no money, and refuses what an admin already corrected', async () => {
      const who = await customer()
      await membershipOf(who.id)
      const { body } = await arrive({ qr: who.code }).expect(200)
      expect((await undo(body.entry.id).expect(200)).body.outcome).toBe('undone')
      expect(await attendanceOf(who.id)).toEqual([])

      const other = await customer()
      const pass = await passOf(other.id)
      const { body: drawnEntry } = await arrive({ qr: other.code }).expect(200)
      await request(server())
        .post(passUrl(pass.passId, ADJUST_PATH))
        .set(getAuthHeader('test-centre-admin'))
        .send({ allowanceId: pass.allowanceId, delta: 1, reason: 'recording_error', clientRequestId: randomUUID() })
        .expect(200)
      const refused = await undo(drawnEntry.entry.id).expect(409)
      expect(refused.body.code).toBe('PASS_NOT_APPLICABLE')
      expect(await attendanceOf(other.id)).toHaveLength(1)
    })

    it('leaves a voided pass as it is: the void gave back what its unplayed uses were worth', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      const { body } = await arrive({ qr: who.code }).expect(200)
      await f.onJih((tx) => tx.pass.update({ where: { id: pass.passId }, data: { voidedAt: new Date() } }))
      const refused = await undo(body.entry.id).expect(409)
      expect(refused.body.code).toBe('HOLDING_VOID')
      expect(await attendanceOf(who.id)).toHaveLength(1)
    })

    it('answers 404 for a check-in, an imported visit and an unknown id', async () => {
      const who = await customer()
      const checkedIn = await f.booking(37_000, who.id)
      const attended = await f.onJih(async (tx) => {
        const person = await tx.person.findFirstOrThrow({ where: { customerProfileId: who.id } })
        const { id } = await tx.attendance.create({
          data: {
            centreId: JIH,
            personId: person.id,
            bookingId: checkedIn.bookingId,
            staffId,
            day: fromLocalDate(today()),
            method: 'desk_scan',
            checkedInAt: new Date(),
          },
        })
        return id
      })
      expect((await undo(attended).expect(404)).body).toEqual(NOT_FOUND)
      const imported = await f.onJih(async (tx) => {
        const person = await tx.person.findFirstOrThrow({ where: { customerProfileId: who.id } })
        const { id } = await tx.attendance.create({
          data: {
            centreId: JIH,
            personId: person.id,
            day: fromLocalDate(today()),
            method: 'imported',
            checkedInAt: new Date(),
          },
        })
        return id
      })
      expect((await undo(imported).expect(404)).body).toEqual(NOT_FOUND)
      expect((await undo(NIL).expect(404)).body).toEqual(NOT_FOUND)
    })
  })

  describe('what went away between the read and the take', () => {
    it('409 HOLDING_VOID for a voided pass or membership', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      const held = await membershipOf(who.id)
      await f.onJih(async (tx) => {
        await tx.pass.update({ where: { id: pass.passId }, data: { voidedAt: new Date() } })
        await tx.membership.update({ where: { id: held.membershipId }, data: { voidedAt: new Date() } })
      })
      for (const body of [pick(pass), { membershipId: held.membershipId }]) {
        const res = await take({ customerProfileId: who.id, ...body }).expect(409)
        expect(res.body).toEqual({ statusCode: 409, code: 'HOLDING_VOID', message: 'This holding has been voided.' })
      }
      expect(await attendanceOf(who.id)).toEqual([])
    })

    it('409 PASS_NOT_APPLICABLE for one used up, ended or no longer valid', async () => {
      const who = await customer()
      const pass = await passOf(who.id, { uses: 1 })
      const held = await membershipOf(who.id)
      await drawn(pass.passId, pass.allowanceId, 1)
      const used = await take({ customerProfileId: who.id, ...pick(pass) }).expect(409)
      expect(used.body).toEqual({
        statusCode: 409,
        code: 'PASS_NOT_APPLICABLE',
        message: 'This pass has too few uses left.',
      })
      const yesterday = fromLocalDate(addDays(today(), -1))
      await f.onJih((tx) =>
        tx.membership.update({
          where: { id: held.membershipId },
          data: { startsOn: fromLocalDate(addDays(today(), -9)), endsOn: yesterday },
        }),
      )
      const ended = await take({ customerProfileId: who.id, membershipId: held.membershipId }).expect(409)
      expect(ended.body.code).toBe('PASS_NOT_APPLICABLE')
      expect(await attendanceOf(who.id)).toEqual([])
    })

    it("404 for another customer's pass, service or membership, or another centre's", async () => {
      const who = await customer()
      const other = await customer()
      const pass = await passOf(other.id)
      const own = await passOf(who.id)
      const held = await membershipOf(other.id)
      for (const body of [
        pick(pass),
        { passId: own.passId, allowanceId: pass.allowanceId },
        { passId: NIL, allowanceId: NIL },
        { membershipId: held.membershipId },
        { membershipId: NIL },
      ]) {
        const res = await take({ customerProfileId: who.id, ...body }).expect(404)
        expect(res.body).toEqual(NOT_FOUND)
      }
      expect(await attendanceOf(who.id)).toEqual([])
    })

    it('XC-3: a row of another centre is the plain 404', async () => {
      const foreign = await inCentre(f.db, SEVER, async (tx) => {
        const { id } = await tx.customerProfile.create({
          data: { centreId: SEVER, language: 'en' },
          select: { id: true },
        })
        return id
      })
      const body = { customerProfileId: foreign, clientRequestId: randomUUID() }
      await expectForeignCentre404(f.app, 'post', ARRIVE, body)
      await expectForeignCentre404(f.app, 'post', BASE, { ...body, membershipId: NIL, via: 'scan' })
    })
  })

  describe("today's list", () => {
    it('lists newest first, with a membership row and no undone row', async () => {
      await clearEntries()
      expect((await list().expect(200)).body).toEqual({ date: today(), entries: [], total: 0 })
      const first = await customer()
      const firstPass = await passOf(first.id)
      await arrive({ qr: first.code }).expect(200)
      const second = await customer()
      await membershipOf(second.id)
      await arrive({ qr: second.code }).expect(200)
      const third = await customer()
      await passOf(third.id)
      const undone = await arrive({ qr: third.code }).expect(200)
      await undo(undone.body.entry.id).expect(200)
      const res = await list().expect(200)
      expect(res.headers['cache-control']).toContain('no-store')
      expect(res.body).toEqual({
        date: today(),
        entries: [
          rowOf(second, { membershipName: 'Členství roční' }),
          rowOf(first, { passName: '10 vstupů', activityName: 'Boulder', remaining: 9, granted: 10 }),
        ],
        total: 2,
      })
      expect(firstPass.passId).toEqual(expect.any(String))
    })

    it('stops at a hundred and still says how many, and leaves out other days and imported visits', async () => {
      await clearEntries()
      const who = await customer()
      const { membershipId } = await membershipOf(who.id)
      await f.onJih(async (tx) => {
        const person = await tx.person.findFirstOrThrow({ where: { customerProfileId: who.id } })
        const row = { centreId: JIH, personId: person.id, staffId, method: 'desk_scan' as const, membershipId }
        await tx.attendance.createMany({
          data: Array.from({ length: 101 }, (_, i) => ({
            ...row,
            day: fromLocalDate(today()),
            checkedInAt: new Date(Date.now() - i * 1000),
          })),
        })
        await tx.attendance.create({
          data: { ...row, day: fromLocalDate(addDays(today(), -1)), checkedInAt: new Date(Date.now() - 86_400_000) },
        })
        await tx.attendance.create({
          data: {
            centreId: JIH,
            personId: person.id,
            method: 'imported',
            day: fromLocalDate(today()),
            checkedInAt: new Date(),
          },
        })
      })
      const res = await list().expect(200)
      expect(res.body.entries).toHaveLength(100)
      expect(res.body.total).toBe(101)
      await clearEntries()
    })
  })

  describe('notes', () => {
    it('notes a valid student status, and an expired one without stopping the entry', async () => {
      const valid = await customer()
      await passOf(valid.id)
      await f.onJih((tx) =>
        groupMembership(tx, {
          profileId: valid.id,
          groupId: students,
          source: 'desk_verified',
          validFrom: addDays(today(), -30),
          validUntil: addDays(today(), 30),
        }),
      )
      const ok = await arrive({ qr: valid.code }).expect(200)
      expect(ok.body.outcome).toBe('entered')
      expect(ok.body.notes).toEqual([{ kind: 'document_valid', groupName: 'Studenti', date: addDays(today(), 30) }])

      const expired = await customer()
      await passOf(expired.id)
      await f.onJih((tx) =>
        groupMembership(tx, {
          profileId: expired.id,
          groupId: students,
          source: 'desk_verified',
          validFrom: addDays(today(), -60),
          validUntil: addDays(today(), -5),
        }),
      )
      const late = await arrive({ qr: expired.code }).expect(200)
      expect(late.body.outcome).toBe('entered')
      expect(late.body.notes).toEqual([{ kind: 'document_expired', groupName: 'Studenti', date: addDays(today(), -5) }])
    })

    it('says nothing of a status with Studentský status off', async () => {
      const who = await customer()
      await passOf(who.id)
      await f.onJih((tx) =>
        groupMembership(tx, {
          profileId: who.id,
          groupId: students,
          source: 'desk_verified',
          validFrom: addDays(today(), -30),
          validUntil: null,
        }),
      )
      await setCentreModules(f.app, f.db, JIH, { moduleStudentStatus: false })
      try {
        expect((await arrive({ qr: who.code }).expect(200)).body.notes).toEqual([])
      } finally {
        await setCentreModules(f.app, f.db, JIH, { moduleStudentStatus: true })
      }
    })
  })

  describe('with Rezervace on', () => {
    beforeAll(async () => {
      await setCentreModules(f.app, f.db, JIH, { moduleReservations: true, moduleBenefitCards: true })
    })

    afterAll(async () => {
      await setCentreModules(f.app, f.db, JIH, { moduleReservations: false, moduleBenefitCards: false })
    })

    it("takes a non-bookable service's pass, and never a bookable one", async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      const res = await arrive({ qr: who.code }).expect(200)
      expect(res.body.outcome).toBe('entered')
      expect(res.body.entry.remaining).toBe(9)
      await undo(res.body.entry.id).expect(200)

      const court = await customer()
      const squash = await passOf(court.id, { name: 'Squash', activityId: CATALOGUE_IDS.activities.squash })
      expect((await arrive({ qr: court.code }).expect(200)).body).toEqual(viewOf(court, { outcome: 'nothing' }))
      const refused = await take({ customerProfileId: court.id, ...pick(squash) }).expect(409)
      expect(refused.body.code).toBe('PASS_NOT_APPLICABLE')
      expect(await usesOf(squash.allowanceId)).toEqual([])
      expect(pass.passId).toEqual(expect.any(String))
    })

    it('takes a pass on an archived court service: archiving stops bookings, never the use of what was sold', async () => {
      const activityId = await nonBookable(`Kurt ${randomUUID().slice(0, 6)}`)
      const who = await customer()
      const court = await passOf(who.id, { name: 'Archivovaný kurt', activityId })
      await f.onJih((tx) =>
        tx.activity.update({ where: { id: activityId }, data: { bookable: true, archivedAt: new Date() } }),
      )
      const res = await arrive({ qr: who.code }).expect(200)
      expect(res.body.outcome).toBe('entered')
      expect(res.body.entry.remaining).toBe(9)
      expect(await usesOf(court.allowanceId)).toHaveLength(1)
    })
  })

  describe('with Rezervace off', () => {
    it('offers a bookable service, draws it and leaves the activity as it is', async () => {
      const who = await customer()
      const squash = await passOf(who.id, { name: 'Squash', activityId: CATALOGUE_IDS.activities.squash })
      const res = await arrive({ qr: who.code }).expect(200)
      expect(res.body.outcome).toBe('entered')
      expect(res.body.entry.activityName).toBe('Squash')
      expect(await usesOf(squash.allowanceId)).toHaveLength(1)
      const activity = await f.onJih((tx) =>
        tx.activity.findUniqueOrThrow({
          where: { id: CATALOGUE_IDS.activities.squash },
          select: { bookable: true },
        }),
      )
      expect(activity.bookable).toBe(true)
    })
  })

  describe('refusal', () => {
    it('404 MODULE_OFF with Check-in off, and with Permanentky off', async () => {
      const who = await customer()
      const refused = { statusCode: 404, code: 'MODULE_OFF', message: 'This is not available at this centre.' }
      await setCentreModules(f.app, f.db, JIH, { moduleCheckIn: false })
      expect((await arrive({ qr: who.code }).expect(404)).body).toEqual(refused)
      expect((await list().expect(404)).body).toEqual(refused)
      await setCentreModules(f.app, f.db, JIH, {
        moduleCheckIn: true,
        moduleReservations: true,
        modulePasses: false,
      })
      expect((await arrive({ qr: who.code }).expect(404)).body).toEqual(refused)
      expect((await undo(NIL).expect(404)).body).toEqual(refused)
      await setCentreModules(f.app, f.db, JIH, { modulePasses: true, moduleReservations: false })
    })
  })

  describe('constraints', () => {
    const row = async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      const held = await membershipOf(who.id)
      return f.onJih(async (tx) => {
        const person = await tx.person.findFirstOrThrow({ where: { customerProfileId: who.id } })
        const use = await tx.passUse.create({
          data: { centreId: JIH, allowanceId: pass.allowanceId, actorKind: 'staff', kind: 'desk_visit', delta: -1 },
          select: { uid: true },
        })
        return {
          use: use.uid,
          held: held.membershipId,
          base: {
            centreId: JIH,
            personId: person.id,
            day: fromLocalDate(today()),
            method: 'desk_scan' as const,
            staffId,
            checkedInAt: new Date(),
          },
        }
      })
    }

    it('checkin_attendance_entry refuses each of its three shapes, and an imported visit passes', async () => {
      const { use, held, base } = await row()
      const booking = await f.booking(37_000, CUSTOMER)
      await constraints.expectRejected(
        (tx) => tx.attendance.create({ data: { ...base, bookingId: booking.bookingId, passUseId: use } }),
        'checkin_attendance_entry',
      )
      await constraints.expectRejected(
        (tx) => tx.attendance.create({ data: { ...base, passUseId: use, membershipId: held } }),
        'checkin_attendance_entry',
      )
      await constraints.expectRejected((tx) => tx.attendance.create({ data: base }), 'checkin_attendance_entry')
      await f.onJih((tx) => tx.attendance.create({ data: { ...base, staffId: null, method: 'imported' } }))
    })

    it('holds one entry per request id and one code per centre', async () => {
      const { held, base } = await row()
      const clientRequestId = randomUUID()
      await f.onJih((tx) => tx.attendance.create({ data: { ...base, membershipId: held, clientRequestId } }))
      await constraints.expectUniqueViolation(
        (tx) => tx.attendance.create({ data: { ...base, membershipId: held, clientRequestId } }),
        ['client_request_id'],
      )
      const a = await customer()
      const b = await customer()
      await constraints.expectUniqueViolation(
        (tx) => tx.customerProfile.update({ where: { id: b.id }, data: { entryToken: a.code } }),
        ['entry_token'],
      )
    })
  })

  describe('[POST] /me/entry-code', () => {
    const CODE = centreUrl('jih', `/${ME_TAG}/${ENTRY_CODE_PATH}`)
    const entryCode = (identity: TestUsername = 'test-customer') =>
      request(server()).post(CODE).set(getAuthHeader(identity))
    const tokenOf = async (id: string) =>
      (await f.onJih((tx) => tx.customerProfile.findUniqueOrThrow({ where: { id }, select: { entryToken: true } })))
        .entryToken
    const clear = (id: string) =>
      f.onJih((tx) => tx.customerProfile.update({ where: { id }, data: { entryToken: null } }))

    beforeEach(() => clear(CUSTOMER))

    it('creates the code once, in the shape a desk scans, and never lets it be stored', async () => {
      const first = await entryCode().expect(200)
      expect(first.headers['cache-control']).toBe('no-store')
      expect(first.body).toEqual({ token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) })
      expect(await tokenOf(CUSTOMER)).toBe(first.body.token)
      const second = await entryCode().expect(200)
      expect(second.body).toEqual(first.body)
    })

    it('agrees across two tabs', async () => {
      const [one, two] = await Promise.all([entryCode().expect(200), entryCode().expect(200)])
      expect(one.body).toEqual(two.body)
      expect(await tokenOf(CUSTOMER)).toBe(one.body.token)
    })

    it('gives another profile another code, and a desk that scans it finds that person', async () => {
      const mine = await entryCode().expect(200)
      const theirs = await entryCode('test-customer-trusted').expect(200)
      expect(theirs.body.token).not.toBe(mine.body.token)
      const found = await arrive({ qr: mine.body.token }).expect(200)
      expect(found.body.customerProfileId).toBe(CUSTOMER)
    })

    it('answers 404 PROFILE_NOT_FOUND to an account with no profile here', async () => {
      const res = await entryCode('test-reception').expect(404)
      expect(res.body).toEqual({
        statusCode: 404,
        code: 'PROFILE_NOT_FOUND',
        message: 'You have no profile at this centre yet.',
      })
    })

    it('is signed in only', async () => {
      await expectSignedIn(f.app, 'post', CODE)
    })

    it('answers MODULE_OFF with Check-in off, with Permanentky off, and writes nothing', async () => {
      const refused = { statusCode: 404, code: 'MODULE_OFF', message: 'This is not available at this centre.' }
      await setCentreModules(f.app, f.db, JIH, { moduleCheckIn: false })
      expect((await entryCode().expect(404)).body).toEqual(refused)
      await setCentreModules(f.app, f.db, JIH, { moduleCheckIn: true, moduleReservations: true, modulePasses: false })
      expect((await entryCode().expect(404)).body).toEqual(refused)
      await setCentreModules(f.app, f.db, JIH, { modulePasses: true, moduleReservations: false })
      expect(await tokenOf(CUSTOMER)).toBeNull()
    })

    it('stays open with Rezervace on, as the entry routes do', async () => {
      await setCentreModules(f.app, f.db, JIH, { moduleReservations: true })
      await entryCode().expect(200)
      await setCentreModules(f.app, f.db, JIH, { moduleReservations: false })
    })

    it('writes the code to no log', async () => {
      const logger = f.app.get(CustomLogger)
      const spies = [
        jest.spyOn(logger, 'log'),
        jest.spyOn(logger, 'warn'),
        jest.spyOn(logger, 'error'),
        jest.spyOn(logger, 'errorWithCapture'),
      ]
      const res = await entryCode().expect(200)
      expect(spies[0]).toHaveBeenCalled()
      expect(JSON.stringify(spies.map((spy) => spy.mock.calls))).not.toContain(res.body.token)
      for (const spy of spies) spy.mockRestore()
    })
  })

  describe('security', () => {
    it('is reception and up on every route, and unknown to a customer', async () => {
      for (const [method, url] of [
        ['post', ARRIVE],
        ['post', BASE],
        ['post', undoUrl(NIL)],
        ['get', BASE],
      ] as const)
        await expectStaffProtected(f.app, method, url, { minRole: StaffRoleEnum.RECEPTION })
    })

    it('refuses a body that names both, neither, half or anything more', async () => {
      const qr = token()
      const id = randomUUID()
      const answers: unknown[] = []
      for (const call of [
        () => arrive({}),
        () => arrive({ qr, customerProfileId: id }),
        () => arrive({ qr: 'short' }),
        () => arrive({ qr, extra: 1 }),
        () => arrive({ qr, clientRequestId: 'nope' }),
        () => take({ customerProfileId: id }),
        () => take({ customerProfileId: id, passId: id }),
        () => take({ customerProfileId: id, allowanceId: id }),
        () => take({ customerProfileId: id, passId: id, allowanceId: id, membershipId: id }),
        () => take({ customerProfileId: id, membershipId: id, via: 'kiosk' }),
        () => take({ customerProfileId: id, membershipId: id, extra: 1 }),
      ]) {
        const res = await call().expect(400)
        expect(res.body.code).toBe('VALIDATION_FAILED')
        answers.push(res.body.details)
      }
      expect(answers).toEqual([
        [
          'qr must match /^[A-Za-z0-9_-]{43}$/ regular expression',
          'qr must be a string',
          'customerProfileId must be a UUID',
        ],
        ['customerProfileId must be sent without qr.'],
        ['qr must match /^[A-Za-z0-9_-]{43}$/ regular expression'],
        ['property extra should not exist'],
        ['clientRequestId must be a UUID'],
        ['passId must be a UUID', 'allowanceId must be a UUID'],
        ['allowanceId must be a UUID'],
        ['passId must be a UUID'],
        ['passId must be sent without membershipId.', 'allowanceId must be sent without membershipId.'],
        ['via must be one of the following values: scan, manual'],
        ['property extra should not exist'],
      ])
    })

    it('writes the code to no log, no answer and no audit value', async () => {
      const who = await customer()
      const pass = await passOf(who.id)
      const logger = f.app.get(CustomLogger)
      const spies = [
        jest.spyOn(logger, 'log'),
        jest.spyOn(logger, 'warn'),
        jest.spyOn(logger, 'error'),
        jest.spyOn(logger, 'errorWithCapture'),
      ]
      const res = await arrive({ qr: who.code }).expect(200)
      await arrive({ qr: 'x'.repeat(42) }).expect(400)
      expect(spies[0]).toHaveBeenCalled()
      expect(JSON.stringify(spies.map((spy) => spy.mock.calls))).not.toContain(who.code)
      for (const spy of spies) spy.mockRestore()
      expect(JSON.stringify(res.body)).not.toContain(who.code)
      const audit = await f.onJih((tx) =>
        tx.auditLogEntry.findMany({
          where: { entityType: 'Pass', entityId: pass.passId },
          select: { oldValues: true, newValues: true },
        }),
      )
      expect(JSON.stringify(audit)).not.toContain(who.code)
    })

    it('copies the names of an entry, never the code', async () => {
      const code = token()
      await f.onJih((tx) => tx.customerProfile.update({ where: { id: CUSTOMER }, data: { entryToken: code } }))
      await passOf(CUSTOMER)
      const entered = await arrive({ qr: code }).expect(200)
      expect(entered.body.outcome).toBe('entered')
      const res = await request(server())
        .post(centreUrl('jih', `/${ME_TAG}/${ME_DATA_EXPORT_PATH}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect(res.text).not.toContain(code)
      const file = JSON.parse(res.text) as { attendance: Record<string, unknown>[] }
      expect(file.attendance).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            bookingId: null,
            method: 'desk_scan',
            activityName: 'Boulder',
            passName: '10 vstupů',
            membershipName: null,
          }),
        ]),
      )
    })
  })
})

/** A held pass as the take route names it. */
const pick = ({ passId, allowanceId }: { passId: string; allowanceId: string }) => ({ passId, allowanceId })
