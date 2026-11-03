import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { BOOKINGS_PATH, PASS_OPTIONS_PATH, PASS_PATH, RECEPTION_PATH } from '../../src/booking/config'
import { todayIn } from '../../src/catalogue/availability/local-time'
import { PAYMENT_PREVIEW_PATH } from '../../src/payments/config'
import {
  ADJUST_PATH,
  CUSTOMER_PARAM,
  DRAW_PATH,
  RECEPTION_CUSTOMER_HOLDINGS_PATH,
  RECEPTION_PASSES_PATH,
} from '../../src/products/config'
import { plantCredit } from '../sales/credit-fixtures'
import { anonymiseProfile } from '../utils/anonymised.utils'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { expectStaffProtected } from '../utils/security.utils'
import { CUSTOMER, JIH, PAYMENTS, productDeskFixtures } from './product-desk-fixtures'

const ACT = CATALOGUE_IDS.activities
const NIL = '00000000-0000-4000-8000-000000000000'
const bookingUrl = (id: string, path: string) => centreUrl('jih', `/${RECEPTION_PATH}/${BOOKINGS_PATH}/${id}/${path}`)
const passUrl = (id: string, path: string) => centreUrl('jih', `/${RECEPTION_PASSES_PATH}/${id}/${path}`)
const holdingsUrl = (profileId: string) =>
  centreUrl('jih', `/${RECEPTION_PATH}/${RECEPTION_CUSTOMER_HOLDINGS_PATH.replace(`:${CUSTOMER_PARAM}`, profileId)}`)

/** Passes design §4.2, plan V7: a voucher in the payment dialog, a pass on a booking, a visit and a correction. */
describe('Desk tenders', () => {
  let f: Awaited<ReturnType<typeof productDeskFixtures>>
  let codes = 0

  const server = () => f.app.getHttpServer() as Parameters<typeof request>[0]
  const newCode = () => {
    codes += 1
    return `POUKAZ-TEST-${String(1000 + codes)}`
  }
  const pay = (
    items: object[],
    tenders: object[],
    clientRequestId: string = randomUUID(),
    identity: TestUsername = 'test-reception',
  ) => request(server()).post(PAYMENTS).set(getAuthHeader(identity)).send({ clientRequestId, items, tenders })
  const item = (fixture: { duePartId: string; bookingId: string }, amountMinor: number) => ({
    duePartId: fixture.duePartId,
    bookingId: fixture.bookingId,
    amountMinor,
  })
  const voucherTender = (code: string, amountMinor: number) => ({ tender: 'voucher', code, amountMinor })
  const voucherLeft = (voucherId: string) => f.balanceOf({ giftVoucherId: voucherId }).then((sum) => 0 - sum)
  const staff = (identity: TestUsername = 'test-reception') => getAuthHeader(identity)
  const options = (bookingId: string) =>
    request(server()).get(bookingUrl(bookingId, PASS_OPTIONS_PATH)).set(staff()).expect(200)
  const apply = (bookingId: string, passId: string, expectedUses = 1) =>
    request(server()).post(bookingUrl(bookingId, PASS_PATH)).set(staff()).send({ passId, expectedUses })
  const giveBack = (bookingId: string) => request(server()).delete(bookingUrl(bookingId, PASS_PATH)).set(staff())
  /** A sold Mix 8 with no end date, so the fixture month's bookings are valid on it. */
  const soldPass = async (customerId: string = CUSTOMER, data = {}) => {
    const product = await f.mix8({ validityMonths: null, ...data })
    const res = await f.sell(product, { customerId }).expect(201)
    return res.body.pass as { id: string; allowances: { id: string; activityId: string }[] }
  }
  const newProfile = (data: object = {}) =>
    f.onJih((tx) =>
      tx.customerProfile
        .create({
          data: {
            centreId: JIH,
            language: 'cs',
            people: { create: { firstName: 'Desk', lastName: 'Profil', relation: 'self' } },
            ...data,
          },
          select: { id: true },
        })
        .then((row) => row.id),
    )
  /** A pass on a service that is not booked, or with `bookable`, on one of its own that is. */
  const saunaPass = async (data: { priceMinor?: number; uses?: number; bookable?: boolean } = {}) => {
    const activityId = await f.onJih(async (tx) => {
      const row = await tx.activity.create({
        data: {
          centreId: JIH,
          name: `Sauna ${randomUUID().slice(0, 6)}`,
          sortOrder: 90,
          slotMinutes: 30,
          minMinutes: 30,
          maxMinutes: 60,
          offeredMinutes: [30],
          horizonDays: 14,
          bookable: data.bookable ?? false,
        },
        select: { id: true },
      })
      return row.id
    })
    const product = await f.onJih((tx) =>
      tx.product.create({
        data: {
          centreId: JIH,
          updatedBy: 'seed',
          soldOnline: true,
          soldAtDesk: true,
          kind: 'pass',
          name: 'Sauna',
          priceMinor: data.priceMinor ?? 30_000,
          vatRateBp: 2100,
          items: { create: [{ activityId, uses: data.uses ?? 3, minutesPerUse: 30 }] },
        },
      }),
    )
    const res = await f.sell(product).expect(201)
    const pass = res.body.pass as { id: string; allowances: { id: string }[] }
    const [allowance] = pass.allowances
    if (!allowance) throw new Error('A sold pass has its allowance.')
    return { passId: pass.id, allowanceId: allowance.id, activityId, productId: product.id }
  }
  const remaining = (body: { allowances: { remaining: number }[] }) => body.allowances[0]?.remaining

  beforeAll(async () => {
    f = await productDeskFixtures()
  })

  afterAll(async () => {
    await f.close()
  })

  describe('what each tender may not buy (§17 call 8)', () => {
    /** A sale's charge with no money behind it: how a product's due part can stand open at the desk. */
    const owed = async (product: Awaited<ReturnType<typeof f.mix8>>) => {
      const sold = await f.sellUnpaid(product, CUSTOMER)
      const part = await f.onJih((tx) =>
        tx.orderDuePart.findFirstOrThrow({ where: { orderId: sold.orderId }, select: { id: true } }),
      )
      return { duePartId: part.id, bookingId: null, amountMinor: product.priceMinor }
    }

    it('a voucher does not pay for a product', async () => {
      const code = 'AAAA-BBBB-CCCC-7001'
      await f.usableVoucher(code, { priceMinor: 400_000, voucherValueMinor: 400_000 })
      const item_ = await owed(await f.mix8({ validityMonths: null, name: 'Mix na dluh' }))
      const refused = await pay([item_], [voucherTender(code, item_.amountMinor)]).expect(409)
      expect(refused.body.code).toBe('PAYMENT_METHOD_UNAVAILABLE')
      await pay([item_], [{ tender: 'cash', amountMinor: item_.amountMinor }]).expect(201)
    })

    it('credit does not pay for a voucher', async () => {
      const item_ = await owed(await f.voucher({ name: 'Poukaz na dluh' }))
      await f.onJih((tx) => plantCredit(tx, CUSTOMER, item_.amountMinor, new Date()))
      const refused = await pay([item_], [{ tender: 'credit', amountMinor: item_.amountMinor }]).expect(409)
      expect(refused.body.code).toBe('PAYMENT_METHOD_UNAVAILABLE')
    })
  })

  describe('a voucher in the payment dialog', () => {
    it('E11: draws what it is told, as a Payment with its receipt, and the booking follows the money', async () => {
      const code = newCode()
      const voucherId = await f.usableVoucher(code)
      const fixture = await f.booking(37000)
      const res = await pay([item(fixture, 37000)], [voucherTender(code, 37000)]).expect(201)
      expect(res.body.payments).toEqual([
        expect.objectContaining({ tender: 'voucher', amountMinor: 37000, roundingMinor: 0, tenderedMinor: null }),
      ])
      expect(await voucherLeft(voucherId)).toBe(63_000)
      expect(await f.balanceOf({ orderId: fixture.orderId })).toBe(0)
      const rows = await f.onJih(async (tx) => ({
        payment: await tx.payment.findUniqueOrThrow({
          where: { id: res.body.payments[0].id },
          select: {
            tender: true,
            giftVoucherId: true,
            documents: { select: { kind: true } },
            ledgerTransaction: { select: { kind: true } },
          },
        }),
        booking: await tx.booking.findUniqueOrThrow({ where: { id: fixture.bookingId }, select: { status: true } }),
      }))
      expect(rows).toEqual({
        payment: {
          tender: 'voucher',
          giftVoucherId: voucherId,
          documents: [{ kind: 'receipt' }],
          ledgerTransaction: { kind: 'voucher_redeem' },
        },
        booking: { status: 'confirmed_paid' },
      })
      // The panel reads a voucher's money too; what a refund does with it is V8's.
      await request(server())
        .get(centreUrl('jih', `/${RECEPTION_PATH}/${BOOKINGS_PATH}/${fixture.bookingId}`))
        .set(staff())
        .expect(200)
      // The panel reads a voucher's money too; what a refund does with it is V8's.
      await request(server())
        .get(centreUrl('jih', `/${RECEPTION_PATH}/${BOOKINGS_PATH}/${fixture.bookingId}`))
        .set(staff())
        .expect(200)
    })

    it('a voucher with no last four, an old short code: the gate reads it and it pays', async () => {
      const code = newCode()
      const voucherId = await f.usableVoucher(code)
      await f.onJih((tx) => tx.giftVoucher.update({ where: { id: voucherId }, data: { codeLast4: null } }))
      const fixture = await f.booking(37000)

      const checked = await request(server())
        .post(centreUrl('jih', '/reception/codes/check'))
        .set(staff())
        .send({ code })
        .expect(200)
      expect(checked.body).toMatchObject({ kind: 'voucher', last4: null, remainingMinor: 100_000 })
      await pay([item(fixture, 37000)], [voucherTender(code, 37000)]).expect(201)
      expect(await voucherLeft(voucherId)).toBe(63_000)
    })

    it('is capped at what it has available, less a live reservation, and nothing is half taken', async () => {
      const code = newCode()
      const voucherId = await f.usableVoucher(code)
      const fixture = await f.booking(120_000)
      const over = await pay([item(fixture, 120_000)], [voucherTender(code, 120_000)]).expect(400)
      expect(over.body).toEqual({
        statusCode: 400,
        code: 'PAYMENT_AMOUNT_MISMATCH',
        message: 'This is more than the voucher has available.',
        details: ['100000'],
      })
      expect(await voucherLeft(voucherId)).toBe(100_000)

      const reservation = await f.onJih(async (tx) => {
        const row = await tx.payment.create({
          data: {
            centreId: JIH,
            customerProfileId: CUSTOMER,
            tender: 'gateway',
            status: 'pending',
            amountMinor: 100,
            currency: 'CZK',
            testMode: true,
            provider: 'comgate',
            gatewayAccountId: await tx.paymentGatewayAccount
              .create({
                data: {
                  centreId: JIH,
                  provider: 'comgate',
                  merchantId: `m-${randomUUID()}`,
                  secretCiphertext: Buffer.from('x'),
                  keyRef: 'x',
                },
                select: { id: true },
              })
              .then((account) => account.id),
            reservedVoucherId: voucherId,
            reservedVoucherMinor: 90_000,
          },
          select: { id: true },
        })
        return row.id
      })
      const checked = await request(server())
        .post(centreUrl('jih', '/reception/codes/check'))
        .set(staff())
        .send({ code })
        .expect(200)
      expect(checked.body.remainingMinor).toBe(10_000)
      const reserved = await pay([item(fixture, 20_000)], [voucherTender(code, 20_000)]).expect(400)
      expect(reserved.body.details).toEqual(['10000'])
      // It stops counting when the payment stops being live; no release path.
      await f.onJih((tx) => tx.payment.update({ where: { id: reservation }, data: { status: 'failed' } }))
      await pay([item(fixture, 20_000)], [voucherTender(code, 20_000)]).expect(201)
      expect(await voucherLeft(voucherId)).toBe(80_000)
    })

    it('splits with cash, refuses a sum off the items, anything tendered, and a tender with the wrong field', async () => {
      const code = newCode()
      const voucherId = await f.usableVoucher(code)
      const fixture = await f.booking(37000)
      const mismatch = await pay([item(fixture, 37000)], [voucherTender(code, 30000)]).expect(400)
      expect(mismatch.body.code).toBe('PAYMENT_AMOUNT_MISMATCH')
      const tendered = await pay(
        [item(fixture, 37000)],
        [{ ...voucherTender(code, 37000), tenderedMinor: 40000 }],
      ).expect(400)
      expect(tendered.body.message).toBe('Only cash can be tendered above the sum.')
      const noCode = await pay([item(fixture, 37000)], [{ tender: 'voucher', amountMinor: 37000 }]).expect(400)
      expect(noCode.body.message).toBe('A voucher needs its code.')
      const onCash = await pay([item(fixture, 37000)], [{ tender: 'cash', amountMinor: 37000, code }]).expect(400)
      expect(onCash.body.message).toBe('Only a voucher takes a code.')
      const twice = await pay([item(fixture, 37000)], [voucherTender(code, 17000), voucherTender(code, 20000)]).expect(
        400,
      )
      expect(twice.body.message).toBe('Each tender can appear once in a payment.')

      const split = await pay(
        [item(fixture, 37000)],
        [voucherTender(code, 17000), { tender: 'cash', amountMinor: 20000 }],
      ).expect(201)
      expect(split.body.payments).toHaveLength(2)
      expect(await voucherLeft(voucherId)).toBe(83_000)
      expect(await f.balanceOf({ orderId: fixture.orderId })).toBe(0)
    })

    it('a repeat answers the first answer, even on a voucher it has just emptied', async () => {
      const code = newCode()
      const voucherId = await f.usableVoucher(code)
      const fixture = await f.booking(100_000)
      const clientRequestId = randomUUID()
      const first = await pay([item(fixture, 100_000)], [voucherTender(code, 100_000)], clientRequestId).expect(201)
      const again = await pay([item(fixture, 100_000)], [voucherTender(code, 100_000)], clientRequestId).expect(201)
      expect(again.body).toEqual(first.body)
      expect(await voucherLeft(voucherId)).toBe(0)
      const empty = await f.booking(1000)
      const refused = await pay([item(empty, 1000)], [voucherTender(code, 1000)]).expect(409)
      expect(refused.body.code).toBe('VOUCHER_EMPTY')
    })

    it('goes through the gate: a wrong code is counted past the rollback, others say why', async () => {
      const fixture = await f.booking(1000)
      const attempts = () => f.onJih((tx) => tx.codeAttempt.count({ where: { centreId: JIH } }))
      const before = await attempts()
      const wrong = await pay([item(fixture, 1000)], [voucherTender('NEEXISTUJE-000', 1000)]).expect(409)
      expect(wrong.body).toEqual({ statusCode: 409, code: 'CODE_NOT_VALID', message: 'This code is not valid.' })
      expect(await attempts()).toBe(before + 1)

      const expiredCode = newCode()
      const expired = await f.usableVoucher(expiredCode)
      await f.onJih((tx) =>
        tx.giftVoucher.update({ where: { id: expired }, data: { validUntil: new Date('2020-01-01') } }),
      )
      const late = await pay([item(fixture, 1000)], [voucherTender(expiredCode, 1000)]).expect(409)
      expect(late.body.code).toBe('CODE_EXPIRED')

      const discount = 'SLEVA-DESK-1'
      const rule = await f.onJih((tx) =>
        tx.discountRule.create({
          data: { centreId: JIH, kind: 'percent', value: 1000, updatedBy: 'seed' },
          select: { id: true },
        }),
      )
      await f.onJih((tx) =>
        tx.discountCode.create({
          data: { centreId: JIH, code: discount, discountRuleId: rule.id, updatedBy: 'seed' },
          select: { id: true },
        }),
      )
      const counted = await attempts()
      const notHere = await pay([item(fixture, 1000)], [voucherTender(discount, 1000)]).expect(409)
      expect(notHere.body.code).toBe('CODE_NOT_VALID')
      expect(await attempts()).toBe(counted)
    })

    it('never keeps or answers the code: not in the audit, the snapshot or the response', async () => {
      const code = newCode()
      await f.usableVoucher(code)
      const fixture = await f.booking(1000)
      const res = await pay([item(fixture, 1000)], [voucherTender(code, 1000)]).expect(201)
      const payment: string = res.body.payments[0].id
      const stored = await f.onJih(async (tx) => ({
        payment: await tx.payment.findUniqueOrThrow({ where: { id: payment } }),
        audit: await tx.auditLogEntry.findMany({ where: { entityType: 'Payment', entityId: payment } }),
        document: await tx.billingDocument.findMany({ where: { paymentId: payment } }),
      }))
      expect(stored.audit).toHaveLength(1)
      expect(
        JSON.stringify([res.body, stored], (_key, value: unknown) =>
          typeof value === 'bigint' ? String(value) : value,
        ),
      ).not.toContain(code)
    })

    it('needs no person: an anonymised booking pays by voucher; a debt pays by voucher too', async () => {
      const code = newCode()
      await f.usableVoucher(code)
      const gone = await newProfile()
      const fixture = await f.booking(5000, gone)
      await f.onJih((tx) => anonymiseProfile(tx, gone, new Date()))
      await pay([item(fixture, 5000)], [voucherTender(code, 5000)]).expect(201)
      expect(await f.balanceOf({ orderId: fixture.orderId })).toBe(0)

      const debt = await f.booking(7000)
      await f.onJih((tx) => tx.orderDuePart.update({ where: { id: debt.duePartId }, data: { dueAt: new Date(0) } }))
      await pay([item(debt, 7000)], [voucherTender(code, 7000)]).expect(201)
      expect(await f.balanceOf({ orderId: debt.orderId })).toBe(0)
    })

    it('reads as its own method on the day, outside the drawer and online; the file names it', async () => {
      const code = newCode()
      await f.usableVoucher(code)
      const date = todayIn('Europe/Prague')
      const read = () =>
        request(server())
          .get(`${PAYMENTS}/daily?date=${date}&pageSize=100`)
          .set(staff())
          .expect(200)
          .then((res) => res.body)
      const before = await read()
      const fixture = await f.booking(11100)
      const res = await pay([item(fixture, 11100)], [voucherTender(code, 11100)]).expect(201)
      const after = await read()
      const sumOf = (body: { byMethod: { method: string; sumMinor: number }[] }, method: string) =>
        body.byMethod.find((row) => row.method === method)?.sumMinor
      expect(after.byMethod.map((row: { method: string }) => row.method)).toEqual([
        'cash',
        'card_terminal',
        'online',
        'voucher',
        'credit',
      ])
      expect(sumOf(after, 'voucher')).toBe((sumOf(before, 'voucher') ?? 0) + 11100)
      expect(sumOf(after, 'online')).toBe(sumOf(before, 'online'))
      expect(after.drawer).toEqual(before.drawer)
      const row = after.rows.data.find(
        (candidate: { paymentId: string }) => candidate.paymentId === res.body.payments[0].id,
      )
      expect(row).toEqual(expect.objectContaining({ method: 'voucher', amountMinor: 11100 }))
      const file = await request(server())
        .post(`${PAYMENTS}/daily/export`)
        .set(staff('test-centre-admin'))
        .send({ date })
        .expect(200)
      expect(file.text).toContain('Poukaz')
    })

    it('the preview answers its figures and never takes a code', async () => {
      const fixture = await f.booking(3000)
      const preview = centreUrl('jih', `/reception/payments/${PAYMENT_PREVIEW_PATH}`)
      const send = (tender: object) =>
        request(server())
          .post(preview)
          .set(staff())
          .send({ items: [item(fixture, 3000)], tenders: [tender] })
      const res = await send({ tender: 'voucher', amountMinor: 3000 }).expect(200)
      expect(res.body).toEqual({
        totalMinor: 3000,
        tenders: [{ tender: 'voucher', dueMinor: 3000, amountMinor: 3000, roundingMinor: 0, changeMinor: null }],
      })
      const refused = await send({ tender: 'voucher', amountMinor: 3000, code: 'POUKAZ' }).expect(400)
      expect(refused.body.details).toEqual(['tenders.0.property code should not exist'])
    })
  })

  describe('a pass on a booking', () => {
    it('security: staff routes; what the whitelist does not name is refused', async () => {
      await expectStaffProtected(f.app, 'get', bookingUrl(NIL, PASS_OPTIONS_PATH), { minRole: StaffRoleEnum.RECEPTION })
      await expectStaffProtected(f.app, 'post', bookingUrl(NIL, PASS_PATH), { minRole: StaffRoleEnum.RECEPTION })
      await expectStaffProtected(f.app, 'delete', bookingUrl(NIL, PASS_PATH), { minRole: StaffRoleEnum.RECEPTION })
      const extra = await request(server())
        .post(bookingUrl(NIL, PASS_PATH))
        .set(staff())
        .send({ passId: NIL, expectedUses: 1, valuePerUseMinor: 1 })
        .expect(400)
      expect(extra.body.details).toEqual(['property valuePerUseMinor should not exist'])
    })

    it('E2 then E7: offered, applied and returned, every entry read back and the status following', async () => {
      const holder = await newProfile()
      const pass = await soldPass(holder)
      const fixture = await f.booking(37000, holder)
      const offered = await options(fixture.bookingId)
      expect(offered.body).toEqual([
        {
          passId: pass.id,
          name: 'Mix 8',
          validUntil: null,
          usesGranted: 5,
          remaining: 5,
          usesNeeded: 1,
          coveredMinor: 37000,
          remainderMinor: 0,
          courts: [{ bookingId: fixture.bookingId, uses: 1, coveredMinor: 37000 }],
        },
      ])

      const applied = await apply(fixture.bookingId, pass.id).expect(200)
      expect(applied.body).toEqual(
        expect.objectContaining({
          status: 'confirmed_paid',
          payment: expect.objectContaining({ settledMinor: 37000, outstandingMinor: 0 }),
        }),
      )
      expect(await f.balanceOf({ orderId: fixture.orderId })).toBe(0)
      expect(await f.balanceOf({ passId: pass.id })).toBe(-157_500)
      const holdings = await request(server())
        .get(centreUrl('jih', `/reception/customers/${holder}/holdings`))
        .set(staff())
        .expect(200)
      expect(remaining(holdings.body.passes[0])).toBe(4)
      expect((await options(fixture.bookingId)).body).toEqual([])
      const due = await request(server()).get(`${PAYMENTS}/due?bookingId=${fixture.bookingId}`).set(staff()).expect(200)
      expect(due.body.items).toEqual([])
      const twice = await apply(fixture.bookingId, pass.id).expect(409)
      expect(twice.body.code).toBe('PASS_NOT_APPLICABLE')

      const returned = await giveBack(fixture.bookingId).expect(200)
      expect(returned.body).toEqual(
        expect.objectContaining({
          status: 'confirmed_unpaid',
          payment: expect.objectContaining({ settledMinor: 0, outstandingMinor: 37000 }),
        }),
      )
      expect(await f.balanceOf({ orderId: fixture.orderId })).toBe(37000)
      expect(await f.balanceOf({ passId: pass.id })).toBe(-180_000)
      const again = await giveBack(fixture.bookingId).expect(409)
      expect(again.body.message).toBe('This booking is not on a pass.')
      const uses = await f.onJih((tx) =>
        tx.passUse.findMany({
          where: { bookingId: fixture.bookingId },
          orderBy: { id: 'asc' },
          select: { kind: true, delta: true, actorKind: true, actorStaffId: true },
        }),
      )
      expect(uses).toEqual([
        { kind: 'booking', delta: -1, actorKind: 'staff', actorStaffId: expect.any(String) },
        { kind: 'return', delta: 1, actorKind: 'staff', actorStaffId: expect.any(String) },
      ])
      const audit = await f.onJih((tx) =>
        tx.auditLogEntry.findMany({
          where: { entityType: 'Pass', entityId: pass.id },
          orderBy: { id: 'asc' },
          select: { newValues: true },
        }),
      )
      expect(audit.map((entry) => entry.newValues)).toEqual([
        { action: 'applied', bookingId: fixture.bookingId, uses: 1, customerProfileId: holder },
        { action: 'returned', bookingId: fixture.bookingId, uses: 1, customerProfileId: holder },
      ])
    })

    it('covers the play and leaves an add-on, capped by what others have settled; two courts draw per booking', async () => {
      const holder = await newProfile()
      const pass = await soldPass(holder)
      const paidPart = await f.booking(37000, holder)
      await pay([item(paidPart, 7000)], [{ tender: 'cash', amountMinor: 7000 }]).expect(201)
      const [offer] = (await options(paidPart.bookingId)).body
      expect(offer).toEqual(expect.objectContaining({ coveredMinor: 30000, remainderMinor: 0 }))
      await apply(paidPart.bookingId, pass.id).expect(200)
      expect(await f.balanceOf({ orderId: paidPart.orderId })).toBe(0)

      const second = await f.booking(37000, holder)
      await apply(second.bookingId, pass.id).expect(200)
      const holdings = await request(server())
        .get(centreUrl('jih', `/reception/customers/${holder}/holdings`))
        .set(staff())
        .expect(200)
      expect(remaining(holdings.body.passes[0])).toBe(3)
    })

    it('draws more uses for a longer booking, and a stale figure is 409 TENDERS_CHANGED', async () => {
      const holder = await newProfile()
      const pass = await soldPass(holder)
      const fixture = await f.booking(55500, holder)
      await f.onJih((tx) =>
        tx.booking.update({
          where: { id: fixture.bookingId },
          data: { endsAt: new Date(new Date(2042, 5, 1, 11, 30).getTime()), startsAt: new Date(2042, 5, 1, 10, 0) },
        }),
      )
      expect((await options(fixture.bookingId)).body[0].usesNeeded).toBe(2)
      const stale = await apply(fixture.bookingId, pass.id, 1).expect(409)
      expect(stale.body).toEqual({
        statusCode: 409,
        code: 'TENDERS_CHANGED',
        message: 'The figures have changed.',
        details: ['2'],
      })
      await apply(fixture.bookingId, pass.id, 2).expect(200)
      expect(await f.balanceOf({ passId: pass.id })).toBe(-135_000)
    })

    it('another holder, a voided or expired pass, or too few uses is refused and not offered', async () => {
      const holder = await newProfile()
      const stranger = await soldPass(await newProfile())
      const fixture = await f.booking(37000, holder)
      expect((await options(fixture.bookingId)).body).toEqual([])
      const other = await apply(fixture.bookingId, stranger.id).expect(409)
      expect(other.body).toEqual({
        statusCode: 409,
        code: 'PASS_NOT_APPLICABLE',
        message: 'This pass does not apply to this booking.',
      })
      const expired = await soldPass(holder)
      await f.onJih((tx) => tx.pass.update({ where: { id: expired.id }, data: { validUntil: new Date('2030-01-01') } }))
      expect((await options(fixture.bookingId)).body).toEqual([])
      expect((await apply(fixture.bookingId, expired.id).expect(409)).body.code).toBe('PASS_NOT_APPLICABLE')
      await f.onJih((tx) =>
        tx.pass.update({ where: { id: expired.id }, data: { validUntil: null, voidedAt: new Date() } }),
      )
      expect((await options(fixture.bookingId)).body).toEqual([])
    })

    it('a merged duplicate pass works for the survivor', async () => {
      const survivor = await newProfile()
      const duplicate = await newProfile()
      const pass = await soldPass(duplicate)
      await f.onJih((tx) =>
        tx.customerProfile.update({
          where: { id: duplicate },
          data: { mergedIntoId: survivor, mergedAt: new Date() },
        }),
      )
      const fixture = await f.booking(37000, survivor)
      expect((await options(fixture.bookingId)).body.map((row: { passId: string }) => row.passId)).toEqual([pass.id])
      await apply(fixture.bookingId, pass.id).expect(200)
    })

    it('an anonymised profile has no one to hold it: nothing offered, 409 on the write', async () => {
      const gone = await newProfile()
      const pass = await soldPass(gone)
      const fixture = await f.booking(5000, gone)
      await f.onJih((tx) => anonymiseProfile(tx, gone, new Date()))
      expect((await options(fixture.bookingId)).body).toEqual([])
      const refused = await apply(fixture.bookingId, pass.id).expect(409)
      expect(refused.body.code).toBe('CUSTOMER_ANONYMISED')
    })

    it('a benefit use on the booking refuses a pass', async () => {
      const holder = await newProfile()
      const pass = await soldPass(holder)
      const fixture = await f.booking(37000, holder)
      await f.onJih(async (tx) => {
        const provider = await tx.benefitProvider.create({
          data: { centreId: JIH, name: `Karta ${randomUUID().slice(0, 6)}`, mark: 'K', enabled: true },
          select: { id: true },
        })
        await tx.benefitCardUse.create({
          data: {
            centreId: JIH,
            bookingId: fixture.bookingId,
            providerId: provider.id,
            cardsDeclared: 1,
            minutesPerCard: 60,
          },
        })
      })
      expect((await options(fixture.bookingId)).body).toEqual([])
      const refused = await apply(fixture.bookingId, pass.id).expect(409)
      expect(refused.body).toEqual({
        statusCode: 409,
        code: 'PASS_NOT_APPLICABLE',
        message: 'This booking is on a benefit card.',
      })
    })

    it('returned, it can go on another pass, and that is the one it stands on', async () => {
      const holder = await newProfile()
      const first = await soldPass(holder)
      const second = await soldPass(holder)
      const fixture = await f.booking(37000, holder)
      await apply(fixture.bookingId, first.id).expect(200)
      await giveBack(fixture.bookingId).expect(200)
      await apply(fixture.bookingId, second.id).expect(200)
      expect(await f.balanceOf({ passId: first.id })).toBe(-180_000)
      expect(await f.balanceOf({ passId: second.id })).toBe(-157_500)
      await giveBack(fixture.bookingId).expect(200)
      expect(await f.balanceOf({ passId: second.id })).toBe(-180_000)
      expect(await f.balanceOf({ orderId: fixture.orderId })).toBe(37000)
    })

    it('returned, it can go on another pass, and that is the one it stands on', async () => {
      const holder = await newProfile()
      const first = await soldPass(holder)
      const second = await soldPass(holder)
      const fixture = await f.booking(37000, holder)
      await apply(fixture.bookingId, first.id).expect(200)
      await giveBack(fixture.bookingId).expect(200)
      await apply(fixture.bookingId, second.id).expect(200)
      expect(await f.balanceOf({ passId: first.id })).toBe(-180_000)
      expect(await f.balanceOf({ passId: second.id })).toBe(-157_500)
      await giveBack(fixture.bookingId).expect(200)
      expect(await f.balanceOf({ passId: second.id })).toBe(-180_000)
      expect(await f.balanceOf({ orderId: fixture.orderId })).toBe(37000)
    })

    it('uses come back only until the booking has ended', async () => {
      const holder = await newProfile()
      const pass = await soldPass(holder)
      const fixture = await f.booking(37000, holder)
      await apply(fixture.bookingId, pass.id).expect(200)
      await f.onJih((tx) =>
        tx.booking.update({
          where: { id: fixture.bookingId },
          data: { startsAt: new Date('2020-03-01T10:00:00Z'), endsAt: new Date('2020-03-01T11:00:00Z') },
        }),
      )
      const late = await giveBack(fixture.bookingId).expect(409)
      expect(late.body.message).toBe('This booking has ended.')
    })
  })

  describe('a visit and a correction', () => {
    it('security: draw is reception, adjust the centre admin; extras are refused', async () => {
      await expectStaffProtected(f.app, 'post', passUrl(NIL, DRAW_PATH), { minRole: StaffRoleEnum.RECEPTION })
      await expectStaffProtected(f.app, 'post', passUrl(NIL, ADJUST_PATH), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      const extra = await request(server())
        .post(passUrl(NIL, DRAW_PATH))
        .set(staff())
        .send({ allowanceId: NIL, uses: 1, clientRequestId: randomUUID(), valueMinor: 1 })
        .expect(400)
      expect(extra.body.details).toEqual(['property valueMinor should not exist'])
    })

    it('draws on a service that is not booked, value to revenue, once per request id', async () => {
      const { passId, allowanceId } = await saunaPass()
      const clientRequestId = randomUUID()
      const send = (uses = 1, id = clientRequestId) =>
        request(server()).post(passUrl(passId, DRAW_PATH)).set(staff()).send({ allowanceId, uses, clientRequestId: id })
      const res = await send().expect(200)
      expect(remaining(res.body)).toBe(2)
      expect(await f.balanceOf({ passId })).toBe(-20_000)
      expect(remaining((await send().expect(200)).body)).toBe(2)
      const rows = await f.onJih((tx) => tx.passUse.findMany({ where: { clientRequestId } }))
      expect(rows.map((row) => [row.kind, row.delta, row.actorKind, row.bookingId])).toEqual([
        ['desk_visit', -1, 'staff', null],
      ])
      const tooMany = await send(3, randomUUID()).expect(409)
      expect(tooMany.body.message).toBe('This pass has too few uses left.')
      const audit = await f.onJih((tx) =>
        tx.auditLogEntry.findFirstOrThrow({ where: { entityType: 'Pass', entityId: passId } }),
      )
      expect(audit.newValues).toEqual({
        remaining: 2,
        action: 'drawn',
        allowanceId,
        uses: -1,
        customerProfileId: CUSTOMER,
      })
    })

    it('E18: a price that does not divide leaves no haléř on the last use', async () => {
      const { passId, allowanceId } = await saunaPass({ priceMinor: 10_000, uses: 3 })
      const send = (uses: number) =>
        request(server())
          .post(passUrl(passId, DRAW_PATH))
          .set(staff())
          .send({ allowanceId, uses, clientRequestId: randomUUID() })
      await send(1).expect(200)
      expect(await f.balanceOf({ passId })).toBe(-6_667)
      await send(2).expect(200)
      expect(await f.balanceOf({ passId })).toBe(0)
      const nothing = await send(1).expect(409)
      expect(nothing.body.code).toBe('PASS_NOT_APPLICABLE')
    })

    it('a bookable service needs a booking; a voided or expired pass is refused; a foreign id is 404', async () => {
      const pass = await soldPass(await newProfile())
      const squash = pass.allowances.find((row) => row.activityId === ACT.squash)
      const bookable = await request(server())
        .post(passUrl(pass.id, DRAW_PATH))
        .set(staff())
        .send({ allowanceId: squash?.id, uses: 1, clientRequestId: randomUUID() })
        .expect(409)
      expect(bookable.body).toEqual({
        statusCode: 409,
        code: 'PASS_USE_NEEDS_BOOKING',
        message: 'Court time goes through a booking.',
      })

      const { passId, allowanceId } = await saunaPass()
      const draw = () =>
        request(server())
          .post(passUrl(passId, DRAW_PATH))
          .set(staff())
          .send({ allowanceId, uses: 1, clientRequestId: randomUUID() })
      await f.onJih((tx) =>
        tx.pass.update({
          where: { id: passId },
          data: { validFrom: new Date('2019-01-01'), validUntil: new Date('2020-01-01') },
        }),
      )
      expect((await draw().expect(409)).body.message).toBe('This pass is not valid today.')
      await f.onJih((tx) => tx.pass.update({ where: { id: passId }, data: { voidedAt: new Date() } }))
      expect((await draw().expect(409)).body.code).toBe('HOLDING_VOID')

      await request(server())
        .post(passUrl(NIL, DRAW_PATH))
        .set(staff())
        .send({ allowanceId, uses: 1, clientRequestId: randomUUID() })
        .expect(404)
      const notItsOwn = await saunaPass()
      await request(server())
        .post(passUrl(notItsOwn.passId, DRAW_PATH))
        .set(staff())
        .send({ allowanceId, uses: 1, clientRequestId: randomUUID() })
        .expect(404)
    })

    it('archiving stops new bookings, never the use of what was sold: an archived court service is drawn at the desk', async () => {
      const { passId, allowanceId, activityId, productId } = await saunaPass({ bookable: true })
      const draw = () =>
        request(server())
          .post(passUrl(passId, DRAW_PATH))
          .set(staff())
          .send({ allowanceId, uses: 1, clientRequestId: randomUUID() })
      expect((await draw().expect(409)).body.code).toBe('PASS_USE_NEEDS_BOOKING')
      const holdingsOf = async () => {
        const res = await request(server()).get(holdingsUrl(CUSTOMER)).set(staff()).expect(200)
        const passes = res.body.passes as { id: string; allowances: { bookable: boolean }[] }[]
        return passes.find((row) => row.id === passId)?.allowances.map((row) => row.bookable)
      }
      expect(await holdingsOf()).toEqual([true])

      await f.onJih(async (tx) => {
        await tx.activity.update({ where: { id: activityId }, data: { archivedAt: new Date() } })
        await tx.product.update({ where: { id: productId }, data: { status: 'archived' } })
      })
      expect(await holdingsOf()).toEqual([false])
      const drawn = await draw().expect(200)
      expect(drawn.body.allowances).toEqual([
        expect.objectContaining({ id: allowanceId, bookable: false, remaining: 2 }),
      ])
      expect(await f.balanceOf({ passId })).toBe(-20_000)
    })

    it('adjust: admin only, a reason required, down draws value and up gives it back', async () => {
      const { passId, allowanceId } = await saunaPass()
      const body = { allowanceId, delta: -1, reason: 'recording_error', clientRequestId: randomUUID() }
      const send = (data: object, identity: TestUsername = 'test-centre-admin') =>
        request(server()).post(passUrl(passId, ADJUST_PATH)).set(staff(identity)).send(data)
      const reception = await send(body, 'test-reception').expect(403)
      expect(reception.body.code).toBe('FORBIDDEN')
      const { reason: _reason, ...noReason } = body
      await send(noReason).expect(400)
      await send({ ...body, reason: 'because' }).expect(400)
      await send({ ...body, delta: 0 }).expect(400)
      await send({ ...body, delta: 1.5 }).expect(400)

      const down = await send(body).expect(200)
      expect(remaining(down.body)).toBe(2)
      expect(await f.balanceOf({ passId })).toBe(-20_000)
      expect(remaining((await send(body).expect(200)).body)).toBe(2)
      const up = await send({ ...body, delta: 1, clientRequestId: randomUUID() }).expect(200)
      expect(remaining(up.body)).toBe(3)
      expect(await f.balanceOf({ passId })).toBe(-30_000)
      const below = await send({ ...body, delta: -4, clientRequestId: randomUUID() }).expect(409)
      expect(below.body.code).toBe('PASS_NOT_APPLICABLE')

      const rows = await f.onJih((tx) =>
        tx.passUse.findMany({
          where: { allowanceId },
          orderBy: { id: 'asc' },
          select: { kind: true, delta: true, reason: true },
        }),
      )
      expect(rows).toEqual([
        { kind: 'adjustment', delta: -1, reason: 'recording_error' },
        { kind: 'adjustment', delta: 1, reason: 'recording_error' },
      ])
    })

    describe('an adjust gives no played use back as money (review M3)', () => {
      const adjust = (passId: string, allowanceId: string, delta: number, reason: string) =>
        request(server())
          .post(passUrl(passId, ADJUST_PATH))
          .set(staff('test-centre-admin'))
          .send({ allowanceId, delta, reason, clientRequestId: randomUUID() })
      const draw = (passId: string, allowanceId: string, uses: number) =>
        request(server())
          .post(passUrl(passId, DRAW_PATH))
          .set(staff())
          .send({ allowanceId, uses, clientRequestId: randomUUID() })
      const voidPreview = (passId: string) =>
        request(server())
          .get(`${passUrl(passId, 'void')}/preview`)
          .set(staff('test-reception-refund'))

      it('stops at what was granted', async () => {
        const { passId, allowanceId } = await saunaPass({ priceMinor: 80_000, uses: 8 })
        const refused = await adjust(passId, allowanceId, 1, 'goodwill').expect(409)
        expect(refused.body.code).toBe('PASS_NOT_APPLICABLE')
        await draw(passId, allowanceId, 2).expect(200)
        await adjust(passId, allowanceId, 3, 'goodwill').expect(409)
        await adjust(passId, allowanceId, 2, 'goodwill').expect(200)
      })

      it('Mix 8 played fully, +8 goodwill: nothing to give back, and those uses still draw, at no value', async () => {
        const { passId, allowanceId } = await saunaPass({ priceMinor: 180_000, uses: 8 })
        await draw(passId, allowanceId, 8).expect(200)
        expect(await f.balanceOf({ passId })).toBe(0)
        const up = await adjust(passId, allowanceId, 8, 'goodwill').expect(200)
        expect(remaining(up.body)).toBe(8)
        expect(up.body.refundable).toBe(false)
        expect(await f.balanceOf({ passId })).toBe(0)
        const refused = await voidPreview(passId).expect(409)
        expect(refused.body.code).toBe('HOLDING_NOT_REFUNDABLE')
        await draw(passId, allowanceId, 3).expect(200)
        expect(await f.balanceOf({ passId })).toBe(0)
        await draw(passId, allowanceId, 5).expect(200)
        expect(await f.balanceOf({ passId })).toBe(0)
      })

      it('half played, goodwill on top: a void gives back what the paid, unplayed uses are worth', async () => {
        const { passId, allowanceId } = await saunaPass({ priceMinor: 100_000, uses: 10 })
        await draw(passId, allowanceId, 5).expect(200)
        await adjust(passId, allowanceId, 5, 'goodwill').expect(200)
        expect(await f.balanceOf({ passId })).toBe(-50_000)
        expect((await voidPreview(passId).expect(200)).body.refundableMinor).toBe(50_000)
      })

      it('a correction down takes uses with no value first: paid uses keep theirs', async () => {
        const { passId, allowanceId } = await saunaPass({ priceMinor: 100_000, uses: 10 })
        await draw(passId, allowanceId, 5).expect(200)
        await adjust(passId, allowanceId, 2, 'goodwill').expect(200)
        await adjust(passId, allowanceId, -3, 'recording_error').expect(200)
        expect(await f.balanceOf({ passId })).toBe(-40_000)
      })

      it('recording_error up undoes a mistaken desk draw with its value, and only that', async () => {
        const { passId, allowanceId } = await saunaPass({ priceMinor: 30_000, uses: 3 })
        await draw(passId, allowanceId, 1).expect(200)
        expect(await f.balanceOf({ passId })).toBe(-20_000)
        await adjust(passId, allowanceId, 1, 'recording_error').expect(200)
        expect(await f.balanceOf({ passId })).toBe(-30_000)
      })

      it('recording_error up on a played court brings no value: its use comes back through the booking, or not at all', async () => {
        const pass = await soldPass()
        const fixture = await f.booking(37000)
        await apply(fixture.bookingId, pass.id).expect(200)
        const before = await f.balanceOf({ passId: pass.id })
        const { id: allowanceId } = await f.onJih((tx) =>
          tx.passAllowance.findFirstOrThrow({ where: { passId: pass.id, uses: { some: {} } }, select: { id: true } }),
        )
        await adjust(pass.id, allowanceId, 1, 'recording_error').expect(200)
        expect(await f.balanceOf({ passId: pass.id })).toBe(before)
      })
    })

    it('a pass of an anonymised holder is refused; a merged duplicate moves with its survivor', async () => {
      const { passId, allowanceId } = await saunaPass()
      const held = await f.onJih((tx) =>
        tx.pass.findUniqueOrThrow({ where: { id: passId }, select: { holderProfileId: true } }),
      )
      expect(held.holderProfileId).toBe(CUSTOMER)
      const gone = await newProfile()
      await f.onJih(async (tx) => {
        await tx.pass.update({ where: { id: passId }, data: { holderProfileId: gone } })
        await anonymiseProfile(tx, gone, new Date())
      })
      const refused = await request(server())
        .post(passUrl(passId, DRAW_PATH))
        .set(staff())
        .send({ allowanceId, uses: 1, clientRequestId: randomUUID() })
        .expect(409)
      expect(refused.body.code).toBe('CUSTOMER_ANONYMISED')

      const other = await saunaPass()
      const duplicate = await newProfile({ mergedIntoId: PEOPLE_IDS.jihCustomer, mergedAt: new Date() })
      await f.onJih((tx) => tx.pass.update({ where: { id: other.passId }, data: { holderProfileId: duplicate } }))
      await request(server())
        .post(passUrl(other.passId, DRAW_PATH))
        .set(staff())
        .send({ allowanceId: other.allowanceId, uses: 1, clientRequestId: randomUUID() })
        .expect(200)
    })
  })
})
