import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { Product } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { BOOKING_PATH, BOOKINGS_PATH, PASS_PATH, PRICE_PATH } from '../../src/booking/config'
import {
  ME_PATH,
  MY_PAYMENTS_PATH,
  MY_PRODUCT_ORDERS_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFRESH_PATH,
  PAYMENT_REFUNDS_PATH,
  PAYMENTS_PATH,
  RECEPTION_PATH,
  REFUNDS_PATH,
} from '../../src/payments/config'
import { PaymentsCronModule } from '../../src/payments/cron/payments-cron.module'
import { RefundSender } from '../../src/payments/refunds/refund-sender'
import { CHECK_PATH, CODES_PATH } from '../../src/products/config'
import { VoucherIssuer } from '../../src/products/vouchers/voucher-issuer.service'
import { openingHoldingPosting } from '../../src/sales/ledger/opening-postings'
import { postLedger } from '../../src/sales/ledger/posting'
import { deskDrawEntries } from '../../src/sales/ledger/product-postings'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { readPgSmokeRun } from '../pg-db'
import { anonymiseProfile } from '../utils/anonymised.utils'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { squashAt } from '../utils/my-bookings.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { CUSTOMER, JIH, PAYMENTS, productDeskFixtures } from './product-desk-fixtures'

const onPg = readPgSmokeRun() ? it : it.skip
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
type Kind = 'passes' | 'vouchers' | 'memberships'

const voidUrl = (kind: Kind, id: string, centre: 'jih' | 'sever' = 'jih') =>
  centreUrl(centre, `/${RECEPTION_PATH}/${kind}/${id}/void`)

/** Passes design §3 (E17), §8.4, §14, plan V10: a void stops the holding and sends its money back the way it came. */
describe('VoidHoldingController', () => {
  let f: Awaited<ReturnType<typeof productDeskFixtures>>

  beforeAll(async () => {
    f = await productDeskFixtures({ imports: [PaymentsCronModule] })
    await seedPricing(f.db)
  })

  afterAll(async () => {
    await f.close()
  })

  const server = () => f.app.getHttpServer() as Parameters<typeof request>[0]
  const REFUND = 'test-reception-refund'
  const choice = (extra: object = {}) => ({
    clientRequestId: randomUUID(),
    target: 'original_method',
    reason: 'customer_request',
    ...extra,
  })
  const send = (kind: Kind, id: string, body: object = choice(), identity: TestUsername = REFUND) =>
    request(server()).post(voidUrl(kind, id)).set(getAuthHeader(identity)).send(body)
  const preview = (kind: Kind, id: string, query = '', identity: TestUsername = REFUND) =>
    request(server())
      .get(`${voidUrl(kind, id)}/preview${query}`)
      .set(getAuthHeader(identity))
  const newProfile = () =>
    f.onJih((tx) =>
      tx.customerProfile
        .create({
          data: {
            centreId: JIH,
            language: 'cs',
            people: { create: { firstName: 'Void', lastName: 'Profil', relation: 'self' } },
          },
          select: { id: true },
        })
        .then((row) => row.id),
    )
  const soldPass = async (customerId: string, tenders?: object[], data: Partial<Product> = {}) => {
    const product = await f.mix8({ validityMonths: null, ...data })
    const res = await f.sell(product, { customerId, ...(tenders ? { tenders } : {}) }).expect(201)
    return { id: res.body.pass.id as string, orderId: res.body.orderId as string }
  }
  const applyTo = (bookingId: string, passId: string, expectedUses = 1) =>
    request(server())
      .post(centreUrl('jih', `/${RECEPTION_PATH}/${BOOKINGS_PATH}/${bookingId}/${PASS_PATH}`))
      .set(getAuthHeader('test-reception'))
      .send({ passId, expectedUses })
      .expect(200)
  /** What the completion job does to a booking that has been played. */
  const played = (bookingId: string) =>
    f.onJih((tx) => tx.booking.update({ where: { id: bookingId }, data: { status: 'completed' } }))
  const giveBack = (bookingId: string) =>
    request(server())
      .delete(centreUrl('jih', `/${RECEPTION_PATH}/${BOOKINGS_PATH}/${bookingId}/${PASS_PATH}`))
      .set(getAuthHeader('test-reception'))
      .expect(200)
  const holdingsOf = async (customerId: string) =>
    (
      await request(server())
        .get(centreUrl('jih', `/reception/customers/${customerId}/holdings`))
        .set(getAuthHeader('test-reception'))
        .expect(200)
    ).body as {
      passes: {
        id: string
        state: string
        refundable: boolean
        fromMembership: boolean
        allowances: { remaining: number }[]
      }[]
      memberships: { id: string; state: string }[]
      vouchers: { id: string; state: string; remainingMinor: number }[]
    }
  const auditOf = (entityType: string, entityId: string) =>
    f.onJih((tx) => tx.auditLogEntry.findMany({ where: { entityType, entityId }, orderBy: { id: 'desc' }, take: 1 }))
  const postingsOf = (orderId: string) =>
    f.onJih(async (tx) => {
      const rows = await tx.ledgerTransaction.findMany({
        where: { entries: { some: { account: { kind: 'order', orderId } } } },
        orderBy: { id: 'asc' },
        select: { kind: true, entries: { select: { amountMinor: true, account: { select: { kind: true } } } } },
      })
      return rows
        .map(({ kind, entries }) => ({
          kind,
          entries: entries
            .map(({ amountMinor, account }): [string, number] => [account.kind, Number(amountMinor)])
            .sort(([a], [b]) => a.localeCompare(b)),
        }))
        .sort((a, b) => a.kind.localeCompare(b.kind))
    })
  const creditNotesOf = (orderId: string) =>
    f.onJih(async (tx) => {
      const refunds = await tx.refund.findMany({ where: { orderId }, select: { id: true } })
      return tx.billingDocument.findMany({
        where: { kind: 'credit_note', refundId: { in: refunds.map((refund) => refund.id) } },
        select: { totalMinor: true },
      })
    })
  const creditOf = (profileId: string) =>
    f.balanceOf({ kind: 'customer_credit', customerProfileId: profileId }).then((sum) => 0 - sum)
  const refundsOf = (orderId: string) =>
    f.onJih((tx) => tx.refund.findMany({ where: { orderId }, orderBy: { id: 'asc' } }))

  describe('security', () => {
    it('is staff only, needs the Refund permission, and another centre finds nothing', async () => {
      const holder = await newProfile()
      const { id: passId } = await soldPass(holder)
      const voucher = await f.sell(await f.voucher(), { customerId: holder }).expect(201)
      const voucherId: string = voucher.body.voucher.id
      const membership = await f.sell(await f.membership(), { customerId: holder }).expect(201)
      const membershipId: string = membership.body.membership.id
      const targets: [Kind, string, object][] = [
        ['passes', passId, {}],
        ['vouchers', voucherId, {}],
        ['memberships', membershipId, { amountMinor: 100 }],
      ]
      for (const [kind, id, extra] of targets) {
        await expectStaffProtected(f.app, 'post', voidUrl(kind, id), { minRole: StaffRoleEnum.RECEPTION })
        await expectStaffProtected(f.app, 'get', `${voidUrl(kind, id)}/preview`, { minRole: StaffRoleEnum.RECEPTION })
        const refused = await send(kind, id, choice(extra), 'test-reception').expect(403)
        expect(refused.body).toEqual({
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'A refund needs the Refund permission.',
        })
        await preview(kind, id, '', 'test-reception').expect(403)
        await expectForeignCentre404(f.app, 'post', voidUrl(kind, id, 'sever'), choice(extra))
      }
      expect((await holdingsOf(holder)).passes[0]).toMatchObject({ state: 'usable', refundable: true })
    })

    it('refuses what the whitelist does not name: an amount on a pass, a system reason, a bad amount', async () => {
      const { id } = await soldPass(await newProfile())
      const extra = await send('passes', id, choice({ amountMinor: 100 })).expect(400)
      expect(extra.body.details).toEqual(['property amountMinor should not exist'])
      for (const reason of ['surplus', 'payment_too_late', 'credit_payout'])
        await send('passes', id, choice({ reason })).expect(400)
      await send('passes', id, choice({ reason: 'other' })).expect(400)
      await send('passes', id, { target: 'original_method', reason: 'other', note: 'x' }).expect(400)
      await send('passes', 'not-a-uuid').expect(400)
      const member = await f.sell(await f.membership(), { customerId: await newProfile() }).expect(201)
      for (const amountMinor of [0, -1, 1.5, '100'])
        await send('memberships', member.body.membership.id, choice({ amountMinor })).expect(400)
      await send('memberships', member.body.membership.id, choice()).expect(400)
    })

    it('a holding that does not exist is 404', async () => {
      await send('passes', randomUUID()).expect(404)
      await send('vouchers', randomUUID()).expect(404)
      await send('memberships', randomUUID(), choice({ amountMinor: 100 })).expect(404)
    })
  })

  describe('a pass', () => {
    it('E17: voided after one use: the rest goes back, the uses go, the use keeps its booking', async () => {
      const holder = await newProfile()
      const revenueBefore = await f.balanceOf({ kind: 'revenue' })
      const cashBefore = await f.balanceOf({ kind: 'cash' })
      const { id, orderId } = await soldPass(holder)
      const { bookingId } = await f.booking(37_000, holder)
      await applyTo(bookingId, id)
      await played(bookingId)

      expect((await preview('passes', id).expect(200)).body).toEqual({
        refundableMinor: 157_500,
        refundSplit: { gatewayMinor: 0, cashMinor: 157_500, terminalMinor: 0, creditMinor: 0 },
      })
      const body = choice()
      const res = await send('passes', id, body)
      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual([
        {
          id: expect.any(String),
          paymentId: expect.any(String),
          amountMinor: 157_500,
          target: 'original_method',
          tender: 'cash',
          status: 'accepted',
          reason: 'customer_request',
          hasNote: false,
          at: expect.any(String),
          staffName: expect.any(String),
        },
      ])

      expect(await postingsOf(orderId)).toEqual([
        {
          kind: 'order_adjustment',
          entries: [
            ['order', -157_500],
            ['pass', 157_500],
          ],
        },
        {
          kind: 'order_charge',
          entries: [
            ['order', 180_000],
            ['pass', -180_000],
          ],
        },
        {
          kind: 'payment',
          entries: [
            ['cash', 180_000],
            ['order', -180_000],
          ],
        },
        {
          kind: 'refund',
          entries: [
            ['cash', -157_500],
            ['order', 157_500],
          ],
        },
      ])
      expect(await f.balanceOf({ passId: id })).toBe(0)
      expect(await f.balanceOf({ orderId })).toBe(0)
      expect((await f.balanceOf({ kind: 'revenue' })) - revenueBefore).toBe(-22_500)
      expect((await f.balanceOf({ kind: 'cash' })) - cashBefore).toBe(22_500)

      const uses = await f.onJih((tx) =>
        tx.passUse.findMany({
          where: { allowance: { passId: id }, kind: 'adjustment' },
          orderBy: { delta: 'asc' },
          select: { delta: true, actorKind: true, reason: true, bookingId: true },
        }),
      )
      expect(uses).toEqual([
        { delta: -4, actorKind: 'staff', reason: null, bookingId: null },
        { delta: -3, actorKind: 'staff', reason: null, bookingId: null },
      ])
      const [pass] = (await holdingsOf(holder)).passes
      expect(pass).toMatchObject({ id, state: 'void', refundable: false })
      expect(pass?.allowances.map((row) => row.remaining).sort()).toEqual([0, 0])
      const booking = await f.onJih((tx) =>
        tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { status: true } }),
      )
      expect(booking.status).toBe('completed')
      expect(await creditNotesOf(orderId)).toEqual([{ totalMinor: 157_500 }])

      const [audit] = await auditOf('Pass', id)
      expect(audit?.newValues).toEqual({
        remaining: 0,
        action: 'voided',
        uses: -7,
        amountMinor: 157_500,
        customerProfileId: holder,
      })
    })

    it('is refused while it has uses on bookings not yet played, naming them; once given back it refunds the whole rest', async () => {
      const holder = await newProfile()
      const { id, orderId } = await soldPass(holder)
      const first = await f.booking(37_000, holder)
      const second = await f.booking(37_000, holder)
      await applyTo(first.bookingId, id)
      await applyTo(second.bookingId, id)
      const expected = {
        statusCode: 409,
        code: 'PASS_HAS_UPCOMING_USES',
        message: 'This pass has uses on bookings not yet played; give those uses back first.',
        details: [first.bookingId, second.bookingId].sort(),
      }
      expect((await send('passes', id).expect(409)).body).toEqual(expected)
      expect((await preview('passes', id).expect(409)).body).toEqual(expected)
      expect(await refundsOf(orderId)).toHaveLength(0)
      expect(await f.balanceOf({ passId: id })).toBe(-135_000)

      await played(first.bookingId)
      expect((await send('passes', id).expect(409)).body.details).toEqual([second.bookingId])

      await giveBack(second.bookingId)
      const res = await send('passes', id).expect(200)
      expect(res.body[0]).toMatchObject({ amountMinor: 157_500, tender: 'cash' })
      expect(await f.balanceOf({ passId: id })).toBe(0)
    })

    it('a void refuses what comes after it: a draw, an offer, a second void; the same request id answers the first', async () => {
      const holder = await newProfile()
      const { id, orderId } = await soldPass(holder)
      const body = choice()
      const first = await send('passes', id, body).expect(200)
      const again = await send('passes', id, body).expect(200)
      expect(again.body).toEqual(first.body)
      expect(await refundsOf(orderId)).toHaveLength(1)

      const other = await send('passes', id).expect(409)
      expect(other.body).toEqual({ statusCode: 409, code: 'HOLDING_VOID', message: 'This holding has been voided.' })
      await preview('passes', id).expect(409)

      const { bookingId } = await f.booking(37_000, holder)
      const offers = await request(server())
        .get(centreUrl('jih', `/${RECEPTION_PATH}/${BOOKINGS_PATH}/${bookingId}/pass-options`))
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(offers.body).toEqual([])
      const applied = await request(server())
        .post(centreUrl('jih', `/${RECEPTION_PATH}/${BOOKINGS_PATH}/${bookingId}/${PASS_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({ passId: id, expectedUses: 1 })
        .expect(409)
      expect(applied.body.code).toBe('PASS_NOT_APPLICABLE')
    })

    onPg('a double tap in parallel writes one void and one refund', async () => {
      const { id, orderId } = await soldPass(await newProfile())
      const body = choice()
      const answers = await Promise.all([send('passes', id, body), send('passes', id, body)])
      expect(answers.map((res) => res.status)).toEqual([200, 200])
      expect(answers[1].body).toEqual(answers[0].body)
      expect(await refundsOf(orderId)).toHaveLength(1)
      expect(await f.balanceOf({ passId: id })).toBe(0)
    })

    it('two tenders: newest money first, a row each with its own request id and credit note', async () => {
      const { id, orderId } = await soldPass(await newProfile(), [
        { tender: 'cash', amountMinor: 100_000 },
        { tender: 'card_terminal', amountMinor: 80_000 },
      ])
      const { body: split } = await preview('passes', id).expect(200)
      const clientRequestId = randomUUID()
      const res = await send('passes', id, choice({ clientRequestId })).expect(200)
      expect(
        res.body.map((row: { tender: string; amountMinor: number }) => [row.tender, row.amountMinor]).sort(),
      ).toEqual([
        ['card_terminal', 80_000],
        ['cash', 100_000],
      ])
      expect(split.refundSplit).toEqual({ gatewayMinor: 0, cashMinor: 100_000, terminalMinor: 80_000, creditMinor: 0 })
      expect(
        (await refundsOf(orderId)).map((row) => (row.clientRequestId ?? '').slice(clientRequestId.length)).sort(),
      ).toEqual(['', ':1'])
      expect(await creditNotesOf(orderId)).toHaveLength(2)
      expect(await f.balanceOf({ orderId })).toBe(0)
      expect((await send('passes', id, choice({ clientRequestId })).expect(200)).body).toEqual(res.body)
    })

    it('goes to credit when asked, and cash is rounded only when it leaves the drawer', async () => {
      const holder = await newProfile()
      const { id, orderId } = await soldPass(holder)
      const res = await send('passes', id, choice({ target: 'credit' })).expect(200)
      expect(res.body[0]).toMatchObject({ target: 'credit', tender: null, status: 'accepted', amountMinor: 180_000 })
      expect(await creditOf(holder)).toBe(180_000)
      expect(await f.balanceOf({ orderId })).toBe(0)

      const odd = await soldPass(await newProfile(), [{ tender: 'cash', amountMinor: 123_450 }], {
        priceMinor: 123_450,
      })
      const refund = await send('passes', odd.id).expect(200)
      expect(refund.body[0].amountMinor).toBe(123_450)
      const [row] = await refundsOf(odd.orderId)
      expect(row?.roundingMinor).toBe(50)
      expect(await f.balanceOf({ orderId: odd.orderId })).toBe(0)
    })

    it('an anonymised customer has no credit to hold it, and nothing is written', async () => {
      const holder = await newProfile()
      const { id, orderId } = await soldPass(holder)
      await f.onJih((tx) => anonymiseProfile(tx, holder, new Date()))
      const refused = await send('passes', id, choice({ target: 'credit' })).expect(409)
      expect(refused.body.code).toBe('REFUND_UNAVAILABLE')
      expect(await f.balanceOf({ passId: id })).toBe(-180_000)
      expect(await f.onJih((tx) => tx.pass.findUniqueOrThrow({ where: { id }, select: { voidedAt: true } }))).toEqual({
        voidedAt: null,
      })
      expect(await refundsOf(orderId)).toHaveLength(0)
      await send('passes', id).expect(200)
    })

    it('a sale with no money behind it has nothing to refund, and nothing is written', async () => {
      const holder = await newProfile()
      const product = await f.mix8({ validityMonths: null })
      const sold = await f.order(product, holder)
      await f.fulfil(sold)
      const pass = await f.onJih((tx) =>
        tx.pass.findFirstOrThrow({ where: { orderLine: { orderId: sold.orderId } }, select: { id: true } }),
      )
      const refused = await send('passes', pass.id).expect(409)
      expect(refused.body.code).toBe('REFUND_UNAVAILABLE')
      expect(await f.balanceOf({ passId: pass.id })).toBe(-180_000)
      expect(await postingsOf(sold.orderId)).toHaveLength(1)
    })

    it('a free-time pass, an imported pass and a used-up pass cannot be refunded, and say so before the action', async () => {
      const holder = await newProfile()
      const membership = await f.membership({
        freeTimeActivityId: CATALOGUE_IDS.activities.squash,
        freeMinutesPerPeriod: 120,
      })
      await f.sell(membership, { customerId: holder }).expect(201)
      const free = (await holdingsOf(holder)).passes.find((pass) => pass.fromMembership)
      expect(free).toMatchObject({ state: 'usable', refundable: false })
      const refused = await send('passes', free?.id ?? '').expect(409)
      expect(refused.body).toEqual({
        statusCode: 409,
        code: 'HOLDING_NOT_REFUNDABLE',
        message: 'A free-time pass goes with its membership.',
      })
      await preview('passes', free?.id ?? '').expect(409)

      const mix = await f.mix8()
      const imported = await f.onJih(async (tx) =>
        tx.pass.create({
          data: {
            centreId: JIH,
            productId: mix.id,
            holderProfileId: holder,
            validFrom: new Date('2026-01-01'),
          },
          select: { id: true },
        }),
      )
      expect((await send('passes', imported.id).expect(409)).body.code).toBe('HOLDING_NOT_REFUNDABLE')
      expect((await holdingsOf(holder)).passes.find((pass) => pass.id === imported.id)).toMatchObject({
        refundable: false,
      })

      const usedUp = await soldPass(holder)
      await f.onJih((tx) =>
        postLedger(tx, {
          kind: 'pass_settlement',
          actor: { kind: 'system', staffId: null },
          occurredAt: new Date(),
          entries: deskDrawEntries(usedUp.id, 180_000),
        }),
      )
      expect((await send('passes', usedUp.id).expect(409)).body.code).toBe('HOLDING_NOT_REFUNDABLE')
      expect((await holdingsOf(holder)).passes.find((pass) => pass.id === usedUp.id)).toMatchObject({
        refundable: false,
      })
    })
  })

  describe('a voucher', () => {
    const newCode = () => randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase()
    const check = (code: string) =>
      request(server())
        .post(centreUrl('jih', `/${RECEPTION_PATH}/${CODES_PATH}/${CHECK_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({ code })
        .expect(200)
    const payByVoucher = (fixture: { duePartId: string; bookingId: string }, code: string, amountMinor: number) =>
      request(server())
        .post(PAYMENTS)
        .set(getAuthHeader('test-reception'))
        .send({
          clientRequestId: randomUUID(),
          items: [{ duePartId: fixture.duePartId, bookingId: fixture.bookingId, amountMinor }],
          tenders: [{ tender: 'voucher', code, amountMinor }],
        })

    it('gives back what it has left, and its code stops: the gate reads HOLDING_VOID', async () => {
      const code = newCode()
      const voucherId = await f.usableVoucher(code)
      const fixture = await f.booking(20_000)
      await payByVoucher(fixture, code, 20_000).expect(201)
      expect((await preview('vouchers', voucherId).expect(200)).body.refundableMinor).toBe(80_000)

      const res = await send('vouchers', voucherId).expect(200)
      expect(res.body[0]).toMatchObject({ amountMinor: 80_000, tender: 'cash', status: 'accepted' })
      expect(await f.balanceOf({ giftVoucherId: voucherId })).toBe(0)

      const refused = await payByVoucher(await f.booking(1000), code, 1000).expect(409)
      expect(refused.body).toEqual({ statusCode: 409, code: 'HOLDING_VOID', message: 'This holding has been voided.' })
      expect((await check(code)).body).toMatchObject({ kind: 'voucher', reason: 'empty' })

      const [audit] = await auditOf('GiftVoucher', voucherId)
      expect(audit?.newValues).toEqual({
        voidedAt: expect.any(String),
        last4: code.slice(-4),
        amountMinor: 80_000,
        customerProfileId: CUSTOMER,
      })
      expect(JSON.stringify(audit?.newValues)).not.toContain(code)
    })

    it('with nothing left it cannot be voided', async () => {
      const code = newCode()
      const voucherId = await f.usableVoucher(code)
      await payByVoucher(await f.booking(100_000), code, 100_000).expect(201)
      const refused = await send('vouchers', voucherId).expect(409)
      expect(refused.body).toEqual({
        statusCode: 409,
        code: 'HOLDING_NOT_REFUNDABLE',
        message: 'This holding has no value left.',
      })
      await preview('vouchers', voucherId).expect(409)
    })

    it('one not yet prepared can be voided, and one imported has nothing to refund', async () => {
      const prepare = jest.spyOn(VoucherIssuer.prototype, 'prepare').mockResolvedValue(false)
      const preparing = await f.sell(await f.voucher()).expect(201)
      prepare.mockRestore()
      expect(preparing.body.voucher.state).toBe('preparing')
      await send('vouchers', preparing.body.voucher.id).expect(200)

      const product = await f.voucher()
      const imported = await f.onJih((tx) =>
        tx.giftVoucher.create({
          data: { centreId: JIH, productId: product.id, faceValueMinor: 100_000, currency: 'CZK' },
          select: { id: true },
        }),
      )
      const refused = await send('vouchers', imported.id).expect(409)
      expect(refused.body.code).toBe('HOLDING_NOT_REFUNDABLE')
    })
  })

  describe('a membership', () => {
    const priced = async (identity: TestUsername, date: string): Promise<number> => {
      const { resourceIds, ...slot } = squashAt(1, date, '19:00')
      const res = await request(server())
        .post(centreUrl('jih', `/${BOOKING_PATH}/${PRICE_PATH}`))
        .set(getAuthHeader(identity))
        .send({ ...slot, resourceId: resourceIds[0], addOns: [] })
      expect(res.status).toBe(200)
      return res.body.totalMinor as number
    }
    const today = () => new Date().toISOString().slice(0, 10)
    const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

    it('with an amount: the group row goes, the member price goes, the free pass goes, a use keeps its booking', async () => {
      const holder = await newProfile()
      const groupId = await f.membershipGroup()
      const product = await f.membership({
        grantsGroupId: groupId,
        freeTimeActivityId: CATALOGUE_IDS.activities.squash,
        freeMinutesPerPeriod: 120,
      })
      const sold = await f.sell(product, { customerId: holder }).expect(201)
      const id: string = sold.body.membership.id
      const orderId: string = sold.body.orderId
      const free = (await holdingsOf(holder)).passes.find((pass) => pass.fromMembership)
      // The fixture's bookings lie far beyond a year's free time.
      await f.onJih((tx) => tx.pass.update({ where: { id: free?.id ?? '' }, data: { validUntil: null } }))
      const { bookingId } = await f.booking(37_000, holder)
      const offers = await request(server())
        .get(centreUrl('jih', `/${RECEPTION_PATH}/${BOOKINGS_PATH}/${bookingId}/pass-options`))
        .set(getAuthHeader('test-reception'))
        .expect(200)
      await applyTo(bookingId, free?.id ?? '', offers.body[0].usesNeeded as number)

      expect((await preview('memberships', id, '?amountMinor=100000').expect(200)).body).toEqual({
        refundableMinor: 480_000,
        refundSplit: { gatewayMinor: 0, cashMinor: 100_000, terminalMinor: 0, creditMinor: 0 },
      })
      const over = await send('memberships', id, choice({ amountMinor: 480_001 })).expect(409)
      expect(over.body).toEqual({
        statusCode: 409,
        code: 'REFUND_TOO_LARGE',
        message: 'This is more than can still be refunded of this membership.',
        details: ['480000'],
      })
      await preview('memberships', id, '?amountMinor=480001').expect(409)

      const res = await send('memberships', id, choice({ amountMinor: 100_000 })).expect(200)
      expect(res.body[0]).toMatchObject({ amountMinor: 100_000, tender: 'cash', status: 'accepted' })
      expect(await postingsOf(orderId)).toEqual([
        {
          kind: 'order_adjustment',
          entries: [
            ['order', -100_000],
            ['revenue', 100_000],
          ],
        },
        {
          kind: 'order_charge',
          entries: [
            ['order', 480_000],
            ['revenue', -480_000],
          ],
        },
        {
          kind: 'payment',
          entries: [
            ['cash', 480_000],
            ['order', -480_000],
          ],
        },
        {
          kind: 'refund',
          entries: [
            ['cash', -100_000],
            ['order', 100_000],
          ],
        },
      ])
      expect(await f.balanceOf({ orderId })).toBe(0)

      const row = await f.onJih((tx) =>
        tx.customerGroupMembership.findFirstOrThrow({ where: { membershipId: id }, select: { revokedAt: true } }),
      )
      expect(row.revokedAt).toEqual(expect.any(Date))
      const holdings = await holdingsOf(holder)
      expect(holdings.memberships[0]).toMatchObject({ id, state: 'void' })
      expect(holdings.passes.find((pass) => pass.id === free?.id)).toMatchObject({
        state: 'void',
        allowances: [expect.objectContaining({ remaining: 0 })],
      })
      const booking = await f.onJih((tx) =>
        tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { status: true } }),
      )
      expect(booking.status).toBe('confirmed_paid')

      // §8.4: the free use keeps its booking. Given back later it finds a dead pass, and no value is stranded on it.
      await giveBack(bookingId)
      expect(await f.balanceOf({ passId: free?.id ?? '' })).toBe(0)
      expect((await holdingsOf(holder)).passes.find((pass) => pass.id === free?.id)?.state).toBe('void')

      const [audit] = await auditOf('Membership', id)
      expect(audit?.newValues).toEqual({
        voidedAt: expect.any(String),
        amountMinor: 100_000,
        customerProfileId: holder,
      })
      expect((await send('memberships', id, choice({ amountMinor: 1 })).expect(409)).body.code).toBe('HOLDING_VOID')
    })

    it('the member price is gone with it, and a later period keeps its dates', async () => {
      const date = inDays(10)
      const before = await priced('test-customer-blocked', date)
      const product = await f.membership({ grantsGroupId: PRICING_IDS.groups.clenove, periodMonths: 1 })
      const first = await f.sell(product, { customerId: PEOPLE_IDS.jihBlocked }).expect(201)
      const later = await f.sell(product, { customerId: PEOPLE_IDS.jihBlocked }).expect(201)
      expect(await priced('test-customer-blocked', date)).toBeLessThan(before)

      await send('memberships', first.body.membership.id, choice({ amountMinor: 1000 })).expect(200)
      expect(await priced('test-customer-blocked', date)).toBe(before)
      expect(today() < later.body.membership.startsOn).toBe(true)
      const rows = await f.onJih((tx) =>
        tx.customerGroupMembership.findMany({
          where: { membershipId: { in: [first.body.membership.id, later.body.membership.id] } },
          orderBy: { validFrom: 'asc' },
          select: { revokedAt: true },
        }),
      )
      expect(rows.map((row) => row.revokedAt !== null)).toEqual([true, false])
      await send('memberships', later.body.membership.id, choice({ amountMinor: 479_000 })).expect(200)
    })

    it('an imported membership has nothing to refund', async () => {
      const holder = await newProfile()
      const product = await f.membership()
      const imported = await f.onJih((tx) =>
        tx.membership.create({
          data: {
            centreId: JIH,
            productId: product.id,
            customerProfileId: holder,
            startsOn: new Date('2026-01-01'),
            endsOn: new Date('2026-12-31'),
          },
          select: { id: true },
        }),
      )
      const refused = await send('memberships', imported.id, choice({ amountMinor: 100 })).expect(409)
      expect(refused.body.code).toBe('HOLDING_NOT_REFUNDABLE')
    })
  })

  describe('an imported holding, with no money (§8.4)', () => {
    const REASON = { reason: 'recording_error' }
    const IMPORTED_VOUCHERS = centreUrl('jih', `/${RECEPTION_PATH}/vouchers/imported`)
    const sendImported = (kind: Kind, id: string, identity: TestUsername = REFUND, centre: 'jih' | 'sever' = 'jih') =>
      request(server())
        .post(`${voidUrl(kind, id, centre)}/imported`)
        .set(getAuthHeader(identity))
        .send(REASON)
    const importedVoucher = async (last4: string, validUntil: Date | null, valueMinor = 50_000) => {
      const product = await f.voucher()
      return f.onJih(async (tx) => {
        const voucher = await tx.giftVoucher.create({
          data: {
            centreId: JIH,
            productId: product.id,
            faceValueMinor: 100_000,
            currency: 'CZK',
            codeHash: randomUUID(),
            codeLast4: last4,
            validUntil,
          },
          select: { id: true },
        })
        await postLedger(
          tx,
          openingHoldingPosting({ kind: 'gift_voucher', voucherId: voucher.id }, valueMinor, new Date()),
        )
        return { id: voucher.id, name: product.name }
      })
    }
    const importedMembership = async () => {
      const holder = await newProfile()
      const product = await f.membership()
      return f.onJih((tx) =>
        tx.membership.create({
          data: {
            centreId: JIH,
            productId: product.id,
            customerProfileId: holder,
            startsOn: new Date('2026-01-01'),
            endsOn: new Date('2026-12-31'),
          },
          select: { id: true },
        }),
      )
    }

    it('takes the Refund permission, is the centre’s own, and names nobody’s money', async () => {
      const voucher = await importedVoucher('AAA1', null)
      const membership = await importedMembership()
      for (const [kind, id] of [
        ['vouchers', voucher.id],
        ['memberships', membership.id],
      ] as [Kind, string][]) {
        await expectStaffProtected(f.app, 'post', `${voidUrl(kind, id)}/imported`, { minRole: StaffRoleEnum.RECEPTION })
        const refused = await sendImported(kind, id, 'test-reception').expect(403)
        expect(refused.body).toEqual({
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'A refund needs the Refund permission.',
        })
        await preview(kind, id, '', 'test-reception').expect(403)
        await expectForeignCentre404(f.app, 'post', `${voidUrl(kind, id, 'sever')}/imported`, REASON)
        await sendImported(kind, id).expect(204)
      }
    })

    it('refuses one sold here, which has its refund', async () => {
      const { id } = await soldPass(await newProfile())
      const refused = await sendImported('passes', id).expect(409)
      expect(refused.body).toEqual({
        statusCode: 409,
        code: 'HOLDING_NOT_REFUNDABLE',
        message: 'This holding was sold through this system: refund it with its void.',
      })
      const sold = await f.sell(await f.voucher()).expect(201)
      await sendImported('vouchers', sold.body.voucher.id).expect(409)
    })

    it('the list: what no card shows, those with no end first, by the last four; a void takes it off', async () => {
      const dated = await importedVoucher('BBB2', new Date('2031-01-31'))
      const open = await importedVoucher('CCC3', null)
      await importedVoucher('ZZZ9', null, 0)
      const sold = await f.sell(await f.voucher()).expect(201)
      const list = (query: string, identity: TestUsername = REFUND) =>
        request(server()).get(`${IMPORTED_VOUCHERS}${query}`).set(getAuthHeader(identity))

      await expectStaffProtected(f.app, 'get', IMPORTED_VOUCHERS, { minRole: StaffRoleEnum.RECEPTION })
      await list('', 'test-reception').expect(403)
      await list('?last4=ABCDE').expect(400)

      const found = await list('?last4=bbb2').expect(200)
      expect(found.body).toEqual({
        data: [{ id: dated.id, name: dated.name, last4: 'BBB2', remainingMinor: 50_000, validUntil: '2031-01-31' }],
        pageSize: 100,
        pageNumber: 0,
        pageCount: 1,
        total: 1,
      })

      const all = (await list('?pageSize=1000').expect(200)).body as {
        data: { id: string; validUntil: string | null }[]
      }
      const ids = all.data.map(({ id }) => id)
      expect(ids.indexOf(open.id)).toBeLessThan(ids.indexOf(dated.id))
      expect(ids).not.toContain(sold.body.voucher.id)
      expect((await list('?last4=ZZZ9').expect(200)).body.total).toBe(0)

      const paged = (await list('?pageSize=1&pageNumber=1').expect(200)).body as { total: number; data: unknown[] }
      expect(paged.data).toHaveLength(1)
      expect(paged.total).toBe(all.data.length)

      await sendImported('vouchers', dated.id).expect(204)
      expect((await list('?last4=BBB2').expect(200)).body.total).toBe(0)
    })
  })

  describe('the manual refund on a holding’s payment', () => {
    const manual = (paymentId: string, amountMinor: number) =>
      request(server())
        .post(centreUrl('jih', `/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`))
        .set(getAuthHeader(REFUND))
        .send(choice({ amountMinor }))
    const paymentOf = async (orderId: string) => {
      const part = await f.onJih((tx) =>
        tx.paymentPart.findFirstOrThrow({ where: { orderId }, select: { paymentId: true } }),
      )
      return part.paymentId
    }

    it('is refused while the holding stands and after its void, whatever the kind', async () => {
      const holder = await newProfile()
      const { id, orderId } = await soldPass(holder)
      const paymentId = await paymentOf(orderId)
      const refused = await manual(paymentId, 1000).expect(409)
      expect(refused.body).toEqual({
        statusCode: 409,
        code: 'HOLDING_NOT_REFUNDABLE',
        message: 'This payment bought a holding: void the holding to refund it.',
      })
      expect(await refundsOf(orderId)).toHaveLength(0)

      const { bookingId } = await f.booking(37_000, holder)
      await applyTo(bookingId, id)
      await played(bookingId)
      await send('passes', id).expect(200)
      expect((await manual(paymentId, 22_500).expect(409)).body.code).toBe('HOLDING_NOT_REFUNDABLE')

      const voucher = await f.sell(await f.voucher(), { customerId: holder }).expect(201)
      await manual(await paymentOf(voucher.body.orderId), 1000).expect(409)
      const member = await f.sell(await f.membership(), { customerId: holder }).expect(201)
      await manual(await paymentOf(member.body.orderId), 1000).expect(409)
      await send('memberships', member.body.membership.id, choice({ amountMinor: 1000 })).expect(200)
      await manual(await paymentOf(member.body.orderId), 1000).expect(409)
    })

    describe('bought online', () => {
      const bought = async () => {
        const product = await f.mix8({ validityMonths: null })
        const res = await request(server())
          .post(centreUrl('jih', `/${ME_PATH}/${MY_PRODUCT_ORDERS_PATH}`))
          .set(getAuthHeader('test-customer'))
          .send({ clientRequestId: randomUUID(), productId: product.id, channel: 'all', acceptTermsVersion: null })
        expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
        const paymentId: string = res.body.paymentId
        const payment = await f.onJih((tx) =>
          tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { parts: true } }),
        )
        comgateFake.pay(payment.providerTransactionId ?? '')
        freezeDate(new Date(Date.now() + 6_000).toISOString())
        await request(server())
          .post(centreUrl('jih', `/${MY_PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFRESH_PATH}`))
          .set(getAuthHeader('test-customer'))
          .expect(200)
        jest.useRealTimers()
        const orderId = payment.parts[0]?.orderId ?? ''
        const pass = await f.onJih((tx) =>
          tx.pass.findFirstOrThrow({ where: { orderLine: { orderId } }, select: { id: true } }),
        )
        return { paymentId, orderId, passId: pass.id }
      }
      const sender = () => f.app.get(RefundSender, { strict: false })

      beforeAll(async () => {
        comgateFake.reset()
        await request(server())
          .put(centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`))
          .set(getAuthHeader('test-centre-admin'))
          .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
          .expect(200)
      })

      it('a void leaves a gateway refund pending for the worker, with its credit note when accepted', async () => {
        const { orderId, passId } = await bought()
        expect((await preview('passes', passId).expect(200)).body.refundSplit).toEqual({
          gatewayMinor: 180_000,
          cashMinor: 0,
          terminalMinor: 0,
          creditMinor: 0,
        })
        const res = await send('passes', passId).expect(200)
        expect(res.body[0]).toMatchObject({ tender: 'gateway', status: 'pending', amountMinor: 180_000 })
        expect(await creditNotesOf(orderId)).toEqual([])
        await sender().run(JIH, new Date(Date.now() + 60_000))
        const [row] = await refundsOf(orderId)
        expect(row?.status).toBe('accepted')
        expect(await creditNotesOf(orderId)).toEqual([{ totalMinor: 180_000 }])
      })

      it('a failed one stays void and overpaid, and re-issues through the manual route, up to what failed', async () => {
        const { orderId, passId, paymentId } = await bought()
        await send('passes', passId).expect(200)
        comgateFake.answerNextRefund('1402')
        await sender().run(JIH, new Date(Date.now() + 60_000))
        const [failed] = await refundsOf(orderId)
        expect(failed?.status).toBe('failed')
        expect(await f.balanceOf({ orderId })).toBe(-180_000)
        expect((await holdingsOf(CUSTOMER)).passes.find((pass) => pass.id === passId)?.state).toBe('void')

        const queue = await request(server())
          .get(centreUrl('jih', `/${REFUNDS_PATH}?status=failed`))
          .set(getAuthHeader(REFUND))
          .expect(200)
        expect(queue.body.data.map((row: { id: string }) => row.id)).toContain(failed?.id)

        await manual(paymentId, 180_001).expect(409)
        await manual(paymentId, 180_000).expect(201)
        await sender().run(JIH, new Date(Date.now() + 120_000))
        const rows = await refundsOf(orderId)
        expect(rows.map((row) => row.status).sort()).toEqual(['accepted', 'failed'])
        expect(await f.balanceOf({ orderId })).toBe(0)
        expect(await f.balanceOf({ passId })).toBe(0)
        await manual(paymentId, 1).expect(409)
      })
    })
  })
})
