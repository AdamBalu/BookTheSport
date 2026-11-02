import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { PaymentMethod } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS, PRODUCT_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { SEEDED_CODES } from '../../prisma/seed/products.seed'
import { effectivePaymentMethods } from '../../src/booking/bookings/effective-payment-methods'
import { BookingCompletionService } from '../../src/booking/completion/booking-completion.service'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { HoldingPassDto, HoldingsDto, ShopProductDto } from '../../src/products/holdings/holdings.dto'
import { ProductKindEnum } from '../../src/products/holdings/holdings.enum'
import { CentreModuleEnum, moduleColumnsOf } from '../../src/tenancy/centre-modules'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { membership } from '../booking/check-in-fixtures'
import { createTestApp } from '../create-app'
import { cardBooking, deskProfile } from '../customer-desk/card-fixtures'
import { seedAll } from '../payments/seed-all'
import { ownerDb } from '../test-db'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, PRAGUE } from '../utils/booking.utils'
import { ALL_MODULES_ON, centreUrl, inCentre, OwnerTx, setCentreModules } from '../utils/centre.utils'
import { court } from '../utils/my-bookings.utils'

const JIH = CENTRE_IDS.jih
const G = PRICING_IDS.groups
const P = PRODUCT_IDS
const ACT = CATALOGUE_IDS.activities
const NIL = '00000000-0000-4000-8000-000000000000'
const MODULE_OFF = { statusCode: 404, code: 'MODULE_OFF', message: 'This is not available at this centre.' }
const REFUND_TO_CREDIT = { target: 'credit', reason: 'customer_request' }

const MIX_8 = {
  kind: 'pass',
  name: 'Mix 9',
  priceMinor: 180_000,
  vatRateBp: 2100,
  soldOnline: true,
  soldAtDesk: true,
  validityMonths: 6,
  items: [{ activityId: ACT.squash, uses: 5 }],
}
const VOUCHER = { kind: 'gift_voucher', name: 'Poukaz 700', priceMinor: 70_000, soldOnline: true, soldAtDesk: false }
const NO_VALIDITY = { kind: 'permanent', untilDate: null, untilMmdd: null, months: null }
const DOCUMENT_VALIDITY = { kind: 'document', untilDate: null, untilMmdd: null, months: null }

type Method = 'get' | 'post' | 'put' | 'patch'
type Off = readonly CentreModuleEnum[]
type Json = Record<string, never> & Record<string, unknown>

/**
 * Centre modules design §7.3, plan T3: what a route's tag can't see. Flags written raw on seeded `jih`, as only a test
 * does. Off never writes a setting, so each block also checks that a row stands as it was and comes back when on.
 */
describe('What a switched-off module changes', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let counter = 0

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const today = () => todayIn(PRAGUE, new Date())
  const setOff = (...off: Off) => {
    const set = { ...ALL_MODULES_ON }
    for (const module of off) set[module] = false
    // Rule 2 (design §3): Benefit cards go with Rezervace and Check-in.
    if (!set[CentreModuleEnum.RESERVATIONS] || !set[CentreModuleEnum.CHECK_IN])
      set[CentreModuleEnum.BENEFIT_CARDS] = false
    return setCentreModules(app, db, JIH, moduleColumnsOf(set))
  }
  const call = (method: Method, path: string, identity: TestUsername, body?: object) => {
    const req = request(app.getHttpServer())[method](centreUrl('jih', path)).set(getAuthHeader(identity))
    return body === undefined ? req : req.send(body)
  }
  const answerOf = async (res: Promise<request.Response> | request.Test) => {
    const { status, body } = await res
    return { status, body: body as unknown }
  }
  const expectModuleOff = async (res: request.Test) => {
    expect(await answerOf(res)).toEqual({ status: 404, body: MODULE_OFF })
  }
  const unique = (name: string) => {
    counter += 1
    return `${name} ${String(counter)}`
  }

  const shop = async (identity: TestUsername = 'test-customer') =>
    (await call('get', '/me/products', identity).expect(200)).body as (ShopProductDto & { creditDrawMinor: number })[]
  const atDesk = async () =>
    (await call('get', '/me/products/at-desk', 'test-customer').expect(200)).body as ShopProductDto[]
  const deskShop = async () =>
    (await call('get', '/reception/products', 'test-reception').expect(200)).body as ShopProductDto[]
  const kinds = (rows: readonly { kind: string }[]) => [...new Set(rows.map(({ kind }) => kind))].sort()
  const productsOf = async (kind: string) =>
    (await call('get', `/products?kind=${kind}`, 'test-centre-admin').expect(200)).body as { name: string }[]
  const sell = (productId: string, priceMinor: number) =>
    call('post', '/reception/product-sales', 'test-reception', {
      clientRequestId: randomUUID(),
      customerId: PEOPLE_IDS.jihCustomer,
      productId,
      tenders: [{ tender: 'cash', amountMinor: priceMinor }],
    })

  /** A Squash hour on Kurt 3, five days on, as test-customer: what the checkout offers. */
  const price = (choice: object = {}, identity: TestUsername = 'test-customer') =>
    call('post', '/booking/price', identity, {
      activityId: ACT.squash,
      startsAt: jihAt(addDays(today(), 5), '10:00').toISOString(),
      minutes: 60,
      courts: [{ resourceId: court(3), addOns: [] }],
      ...choice,
    })
  const checkoutOf = async (choice: object = {}) => {
    const res = await price(choice)
    expect({ status: res.status, body: res.status === 200 ? null : (res.body as unknown) }).toEqual({
      status: 200,
      body: null,
    })
    return (res.body as { checkout: Json }).checkout as unknown as {
      remainderMethods: string[]
      passOffers: unknown[]
      voucherAccepted: boolean
      credit: { remainderMethodsWithoutCredit: string[] } | null
      benefitOffers: unknown[]
    }
  }

  /** A desk booking of a fresh profile, far from any seeded one: the hour of day is what keeps it off the others. */
  const booked = (startsAt: Date, status: 'confirmed_paid' | 'confirmed_unpaid') =>
    onJih(async (tx) => {
      const profileId = await deskProfile(tx, { firstName: 'Karel', lastName: 'Novotný', phoneE164: null })
      const booking = await cardBooking(tx, {
        profileId,
        startsAt,
        status,
        ...(status === 'confirmed_paid' ? { paid: true } : {}),
      })
      return { profileId, ...booking }
    })
  const bookingStatus = (id: string) =>
    onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id }, select: { status: true } }))
  const panel = async (id: string) =>
    (await call('get', `/reception/bookings/${id}`, 'test-centre-admin').expect(200)).body as {
      version: number
      actions: {
        checkIn: { allowed: boolean; reason: string | null }
        cancel: { refundCreditAllowed: boolean; feeMinor: number; refundMinor: number }
      }
    }
  const hover = async (id: string) =>
    (await call('get', `/reception/bookings/${id}/summary`, 'test-reception').expect(200)).body as {
      checkIn: { allowed: boolean }
    }
  const storedSettings = () =>
    onJih((tx) =>
      tx.centreSettings.findUniqueOrThrow({
        where: { centreId: JIH },
        select: { checkInMode: true, selfCheckInEnabled: true },
      }),
    )
  const rules = async () =>
    (await call('get', '/booking/rules', 'test-centre-admin').expect(200)).body as {
      holdMinutes: number
      payLater: { activityIds: string[]; groupIds: string[] }
      cancellation: { refundTarget: string; refundTargets: string[]; tiers: object[]; noShow: object }
      lateCancel: object
      checkIn: { mode: string; selfCheckIn: boolean }
    }
  const saveBody = async (change: object = {}) => {
    const { holdMinutes, payLater, cancellation, lateCancel } = await rules()
    return {
      holdMinutes,
      payLater: { activityIds: payLater.activityIds, groupIds: payLater.groupIds },
      cancellation: {
        refundTarget: cancellation.refundTarget,
        tiers: cancellation.tiers,
        noShow: cancellation.noShow,
      },
      lateCancel,
      ...change,
    }
  }
  const customerPass = async (name: string): Promise<HoldingPassDto> => {
    const res = await call('get', '/me/holdings', 'test-customer').expect(200)
    const pass = (res.body as HoldingsDto).passes.find((row) => row.name === name)
    if (!pass) throw new Error(`No pass named ${name}.`)
    return pass
  }
  const allowanceOf = (pass: HoldingPassDto, activityName: string) => {
    const allowance = pass.allowances.find((row) => row.activityName === activityName)
    if (!allowance) throw new Error(`No allowance for ${activityName}.`)
    return allowance
  }

  beforeAll(async () => {
    app = await createTestApp()
    db = ownerDb(app)
    await seedAll(db)
  })

  afterEach(async () => {
    await setOff()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('effectivePaymentMethods', () => {
    const ALL = Object.values(PaymentMethod)

    it.each([
      [PaymentMethod.gateway, CentreModuleEnum.ONLINE_PAYMENTS],
      [PaymentMethod.credit, CentreModuleEnum.CREDIT],
      [PaymentMethod.pass, CentreModuleEnum.PASSES],
      [PaymentMethod.voucher, CentreModuleEnum.VOUCHERS],
      [PaymentMethod.benefit_card, CentreModuleEnum.BENEFIT_CARDS],
    ])('%s goes with %s, and nothing else moves', (method, module) => {
      expect(effectivePaymentMethods(ALL, ALL_MODULES_ON)).toEqual(ALL)
      expect(effectivePaymentMethods(ALL, { ...ALL_MODULES_ON, [module]: false })).toEqual(
        ALL.filter((row) => row !== method),
      )
    })
  })

  describe('Permanentky off', () => {
    beforeEach(() => setOff(CentreModuleEnum.PASSES))

    it('refuses a pass and a membership in the catalogue, takes a gift voucher, and lists no off kind', async () => {
      await expectModuleOff(call('post', '/products', 'test-centre-admin', { ...MIX_8, name: unique('Mix') }))
      const created = await call('post', '/products', 'test-centre-admin', { ...VOUCHER, name: unique('Poukaz') })
      expect(created.status).toBe(201)
      expect(await productsOf('pass')).toEqual([])
      expect(await productsOf('membership')).toEqual([])
      expect((await productsOf('gift_voucher')).length).toBeGreaterThan(0)
    })

    it('refuses an edit, a new item list, an archive and a restore of a pass', async () => {
      const admin = 'test-centre-admin'
      await expectModuleOff(call('patch', `/products/${P.mix8}`, admin, { name: unique('Mix') }))
      await expectModuleOff(call('put', `/products/${P.mix8}/items`, admin, { items: MIX_8.items }))
      await expectModuleOff(call('post', `/products/${P.mix8}/archive`, admin))
      await expectModuleOff(call('post', `/products/${P.squash5Archived}/restore`, admin))
    })

    it('sells no pass at the desk or online, and still sells a voucher', async () => {
      await expectModuleOff(sell(P.squash10, 100_000))
      await expectModuleOff(sell(P.membershipYear, 480_000))
      expect(kinds(await shop())).toEqual(['gift_voucher'])
      expect(kinds(await deskShop())).toEqual(['gift_voucher'])
      await expectModuleOff(call('get', `/me/products/${P.squash10}/dates?validFrom=${today()}`, 'test-customer'))
    })

    it('offers no pass at a checkout, and refuses one named there as a pass that does not apply', async () => {
      await setOff()
      const { id: passId } = await customerPass('Mix 8')
      expect((await checkoutOf()).passOffers).toEqual([expect.objectContaining({ passId })])
      expect((await checkoutOf({ passId })).passOffers).toEqual([expect.objectContaining({ passId })])
      await setOff(CentreModuleEnum.PASSES)
      const refused = await answerOf(price({ passId }))
      expect(refused).toEqual({
        status: 409,
        body: { statusCode: 409, code: 'PASS_NOT_APPLICABLE', message: 'This pass cannot be used for this booking.' },
      })
      expect((await checkoutOf()).passOffers).toEqual([])
    })

    it('leaves every product as it was, and switching on lists them again', async () => {
      const before = await onJih((tx) => tx.product.count({ where: { centreId: JIH, kind: 'pass', status: 'active' } }))
      await setOff()
      expect((await productsOf('pass')).length).toBe(before)
      expect(kinds(await shop())).toEqual(expect.arrayContaining(['pass', 'membership', 'gift_voucher']))
    })
  })

  describe('Poukazy off', () => {
    beforeEach(() => setOff(CentreModuleEnum.VOUCHERS))

    it('refuses a gift voucher in the catalogue, takes a pass, and lists no voucher', async () => {
      await expectModuleOff(call('post', '/products', 'test-centre-admin', { ...VOUCHER, name: unique('Poukaz') }))
      const created = await call('post', '/products', 'test-centre-admin', { ...MIX_8, name: unique('Mix') })
      expect({ status: created.status, body: created.status === 201 ? null : (created.body as unknown) }).toEqual({
        status: 201,
        body: null,
      })
      expect(await productsOf('gift_voucher')).toEqual([])
      expect((await productsOf('pass')).length).toBeGreaterThan(0)
    })

    it('sells no voucher, at the desk or online', async () => {
      await expectModuleOff(sell(P.voucher500, 50_000))
      expect(kinds(await shop())).toEqual(['membership', 'pass'])
      expect(kinds(await deskShop())).toEqual(['membership', 'pass'])
    })

    it('takes no voucher tender at the desk, in the preview or the payment', async () => {
      const body = { items: [{ duePartId: NIL, bookingId: null, amountMinor: 100 }] }
      const tender = { tender: 'voucher', amountMinor: 100 }
      await expectModuleOff(
        call('post', '/reception/payments/preview', 'test-reception', { ...body, tenders: [tender] }),
      )
      await expectModuleOff(
        call('post', '/reception/payments', 'test-reception', {
          ...body,
          tenders: [{ ...tender, code: 'NOPE' }],
          clientRequestId: randomUUID(),
        }),
      )
    })

    it('takes neither a voucher nor a discount code at a checkout', async () => {
      expect((await checkoutOf()).voucherAccepted).toBe(false)
      await expectModuleOff(price({ discountCode: SEEDED_CODES.jaro }))
      await setOff()
      expect((await checkoutOf()).voucherAccepted).toBe(true)
    })
  })

  describe('Online platby off', () => {
    const gatewayMethods = () =>
      onJih((tx) => tx.activity.findUniqueOrThrow({ where: { id: ACT.squash }, select: { paymentMethods: true } }))

    it('sells nothing online and leads to what the desk sells, though a gateway account stands', async () => {
      expect((await shop()).length).toBeGreaterThan(0)
      expect(await atDesk()).toEqual([])
      const desk = await deskShop()
      await setOff(CentreModuleEnum.ONLINE_PAYMENTS)
      expect(await shop()).toEqual([])
      expect(await atDesk()).toEqual(desk)
    })

    it('reads the same at a centre with no gateway account', async () => {
      const account = () => onJih((tx) => tx.paymentGatewayAccount.findFirstOrThrow({ where: { archivedAt: null } }))
      const { id } = await account()
      await onJih((tx) => tx.paymentGatewayAccount.update({ where: { id }, data: { archivedAt: new Date() } }))
      try {
        const on = await atDesk()
        expect(on.length).toBeGreaterThan(0)
        await setOff(CentreModuleEnum.ONLINE_PAYMENTS)
        expect(await atDesk()).toEqual(on)
      } finally {
        await onJih((tx) => tx.paymentGatewayAccount.update({ where: { id }, data: { archivedAt: null } }))
      }
    })

    it('offers no gateway at a checkout, leaves the column, and offers it again when on', async () => {
      const stored = await gatewayMethods()
      expect(stored.paymentMethods).toContain(PaymentMethod.gateway)
      // Without the credit tile: credit pays this customer's court whole, which leaves the gateway nothing to take.
      const methods = async () => (await checkoutOf()).credit?.remainderMethodsWithoutCredit
      expect(await methods()).toContain('gateway')
      await setOff(CentreModuleEnum.ONLINE_PAYMENTS)
      expect(await methods()).not.toContain('gateway')
      expect(await gatewayMethods()).toEqual(stored)
      await setOff()
      expect(await methods()).toContain('gateway')
    })

    it('says a wallet tops up at the desk, and keeps the presets readable', async () => {
      const wallet = async () =>
        (await call('get', '/me/wallet', 'test-customer').expect(200)).body as {
          topUp: { online: boolean; presetsMinor: number[] }
        }
      const on = await wallet()
      expect(on.topUp.online).toBe(true)
      await setOff(CentreModuleEnum.ONLINE_PAYMENTS)
      expect((await wallet()).topUp).toEqual({ ...on.topUp, online: false })
    })
  })

  describe('Kredit off', () => {
    /** Past the refund gate; what's left to refuse is that nothing is due on a part that doesn't exist. */
    const recordPayment = (tender: string, duePartId: string, bookingId: string | null, amountMinor: number) =>
      call('post', '/reception/payments', 'test-reception', {
        clientRequestId: randomUUID(),
        items: [{ duePartId, bookingId, amountMinor }],
        tenders: [{ tender, amountMinor }],
      })

    it('takes no credit tender at the desk, and takes cash', async () => {
      const { bookingId, orderId } = await booked(jihAt(addDays(today(), 9), '05:00'), 'confirmed_unpaid')
      const { id: duePartId, amountMinor } = await onJih((tx) =>
        tx.orderDuePart.findFirstOrThrow({ where: { orderId }, select: { id: true, amountMinor: true } }),
      )
      await setOff(CentreModuleEnum.CREDIT)
      await expectModuleOff(recordPayment('credit', duePartId, bookingId, amountMinor))
      await expectModuleOff(
        call('post', '/reception/payments/preview', 'test-reception', {
          items: [{ duePartId, bookingId, amountMinor }],
          tenders: [{ tender: 'credit', amountMinor }],
        }),
      )
      const cash = await recordPayment('cash', duePartId, bookingId, amountMinor)
      expect({ status: cash.status, body: cash.status === 201 ? null : (cash.body as unknown) }).toEqual({
        status: 201,
        body: null,
      })
    })

    it('shows the desk no balance to take from, whatever the customer holds', async () => {
      const { bookingId } = await booked(jihAt(addDays(today(), 9), '06:00'), 'confirmed_unpaid')
      const due = () =>
        call('get', `/reception/payments/due?bookingId=${bookingId}`, 'test-reception')
          .expect(200)
          .then((res) => (res.body as { creditAvailableMinor: number | null }).creditAvailableMinor)
      expect(await due()).toBe(0)
      await setOff(CentreModuleEnum.CREDIT)
      expect(await due()).toBeNull()
    })

    it('refuses credit as a policy target, offers it no longer, and leaves the stored one', async () => {
      await setOff(CentreModuleEnum.CREDIT)
      const body = await saveBody()
      expect(body.cancellation.refundTarget).toBe('credit')
      expect(await answerOf(call('put', '/booking/rules', 'test-centre-admin', body))).toEqual({
        status: 409,
        body: {
          statusCode: 409,
          code: 'REFUND_TARGET_UNAVAILABLE',
          message: 'Refunds to credit are not available at this centre.',
        },
      })
      const off = await rules()
      expect(off.cancellation.refundTargets).toEqual([])
      expect(off.cancellation.refundTarget).toBe('credit')
      await setOff()
      expect((await rules()).cancellation.refundTargets).toEqual(['credit'])
    })

    it('refuses a refund a person sends to credit, and lets the same refund go another way', async () => {
      const staff = 'test-reception-refund'
      await setOff(CentreModuleEnum.CREDIT)
      await expectModuleOff(
        call('post', `/payments/${NIL}/refunds`, staff, {
          ...REFUND_TO_CREDIT,
          amountMinor: 100,
          clientRequestId: randomUUID(),
        }),
      )
      await expectModuleOff(call('get', `/payments/${NIL}/refunds/preview?amountMinor=100&target=credit`, staff))
      const elsewhere = await answerOf(
        call('post', `/payments/${NIL}/refunds`, staff, {
          target: 'original_method',
          reason: 'customer_request',
          amountMinor: 100,
          clientRequestId: randomUUID(),
        }),
      )
      expect(elsewhere.status).toBe(404)
      expect(elsewhere.body).toEqual(expect.objectContaining({ code: 'NOT_FOUND' }))
    })

    it('refuses a desk cancellation that refunds to credit, and says so in the panel', async () => {
      const { bookingId } = await booked(jihAt(addDays(today(), 9), '07:00'), 'confirmed_unpaid')
      const { id: duePartId, amountMinor } = await onJih((tx) =>
        tx.orderDuePart.findFirstOrThrow({
          where: { order: { bookings: { some: { id: bookingId } } } },
          select: { id: true, amountMinor: true },
        }),
      )
      await recordPayment('cash', duePartId, bookingId, amountMinor).expect(201)
      const on = await panel(bookingId)
      expect(on.actions.cancel.refundCreditAllowed).toBe(true)
      await setOff(CentreModuleEnum.CREDIT)
      const off = await panel(bookingId)
      expect(off.actions.cancel.refundCreditAllowed).toBe(false)
      expect(off.actions.cancel.refundMinor).toBeGreaterThan(0)
      await expectModuleOff(
        call('post', `/reception/bookings/${bookingId}/cancel`, 'test-reception-refund', {
          expectedVersion: off.version,
          expectedFeeMinor: off.actions.cancel.feeMinor,
          refund: REFUND_TO_CREDIT,
        }),
      )
      expect(await bookingStatus(bookingId)).toEqual({ status: 'confirmed_paid' })
    })

    it('offers no credit at a checkout or a purchase', async () => {
      const draws = async () =>
        (await shop()).filter(({ kind }) => kind !== ProductKindEnum.GIFT_VOUCHER).map((row) => row.creditDrawMinor)
      expect((await draws()).some((draw) => draw > 0)).toBe(true)
      expect((await checkoutOf()).credit).not.toBeNull()
      await setOff(CentreModuleEnum.CREDIT)
      expect(new Set(await draws())).toEqual(new Set([0]))
      expect((await checkoutOf()).credit).toBeNull()
      await expectModuleOff(
        call('post', '/me/product-orders', 'test-customer', {
          clientRequestId: randomUUID(),
          productId: P.squash10,
          channel: 'all',
          acceptTermsVersion: null,
          credit: { expectedMinor: 100 },
        }),
      )
    })
  })

  describe('Benefit cards off', () => {
    it('offers no scheme at a checkout and takes no card', async () => {
      const on = await checkoutOf()
      const offers = on.benefitOffers as { providerId: string }[]
      const [offer] = offers
      if (!offer) throw new Error('The seed covers Squash with a provider.')
      await setOff(CentreModuleEnum.BENEFIT_CARDS)
      expect((await checkoutOf()).benefitOffers).toEqual([])
      expect(await answerOf(price({ benefitCards: { providerId: offer.providerId, cards: 1 } }))).toEqual({
        status: 409,
        body: {
          statusCode: 409,
          code: 'BENEFIT_NOT_COVERED',
          message: 'This benefit card does not cover this activity.',
        },
      })
    })
  })

  describe('Check-in off', () => {
    /** Unpaid, yesterday: under `when_needed` it needs the desk, so only `off` closes it. */
    const endedUnpaid = (time: string) => booked(jihAt(addDays(today(), -1), time), 'confirmed_unpaid')
    const sweep = () =>
      app.get(TenantDb).run(JIH, (tx) => app.get(BookingCompletionService).completeBatch(tx, new Date(), null, 500))

    it('reads as off to the desk, and to no one writes anything; the rules still show what is stored', async () => {
      const stored = await storedSettings()
      expect(stored.checkInMode).not.toBe('off')
      const { bookingId } = await booked(jihAt(addDays(today(), -1), '02:00'), 'confirmed_paid')
      expect((await panel(bookingId)).actions.checkIn.allowed).toBe(true)
      expect((await hover(bookingId)).checkIn.allowed).toBe(true)
      await setOff(CentreModuleEnum.CHECK_IN)
      expect((await panel(bookingId)).actions.checkIn).toEqual(
        expect.objectContaining({ allowed: false, reason: 'off' }),
      )
      expect((await hover(bookingId)).checkIn.allowed).toBe(false)
      expect((await rules()).checkIn.mode).toBe(stored.checkInMode)
      expect(await storedSettings()).toEqual(stored)
      await setOff()
      expect((await panel(bookingId)).actions.checkIn.allowed).toBe(true)
    })

    it('closes an ended booking with reasons, which the stored mode leaves open', async () => {
      const { bookingId } = await endedUnpaid('03:00')
      await sweep()
      expect(await bookingStatus(bookingId)).toEqual({ status: 'confirmed_unpaid' })
      await setOff(CentreModuleEnum.CHECK_IN)
      await sweep()
      expect(await bookingStatus(bookingId)).toEqual({ status: 'completed' })
      const event = await onJih((tx) =>
        tx.bookingEvent.findFirstOrThrow({
          where: { bookingId, toStatus: 'completed' },
          select: { details: true },
        }),
      )
      expect(event.details).toEqual({ reason: 'ended', mode: 'off' })
    })

    it('applies the stored mode again when on', async () => {
      await setOff(CentreModuleEnum.CHECK_IN)
      await setOff()
      const { bookingId } = await endedUnpaid('04:00')
      await sweep()
      expect(await bookingStatus(bookingId)).toEqual({ status: 'confirmed_unpaid' })
    })

    it('ignores `checkIn` in a save, so the stored mode stays', async () => {
      const stored = await storedSettings()
      await setOff(CentreModuleEnum.CHECK_IN)
      const body = await saveBody({ checkIn: { mode: 'off', selfCheckIn: !stored.selfCheckInEnabled } })
      const res = await call('put', '/booking/rules', 'test-centre-admin', body)
      expect({ status: res.status, body: res.status === 200 ? null : (res.body as unknown) }).toEqual({
        status: 200,
        body: null,
      })
      expect(await storedSettings()).toEqual(stored)
    })

    it('takes `checkIn` in a save when on', async () => {
      const stored = await storedSettings()
      const body = await saveBody({ checkIn: { mode: 'everyone', selfCheckIn: stored.selfCheckInEnabled } })
      await call('put', '/booking/rules', 'test-centre-admin', body).expect(200)
      expect(await storedSettings()).toEqual({ ...stored, checkInMode: 'everyone' })
      await call(
        'put',
        '/booking/rules',
        'test-centre-admin',
        await saveBody({
          checkIn: { mode: stored.checkInMode, selfCheckIn: stored.selfCheckInEnabled },
        }),
      ).expect(200)
    })
  })

  describe('Studentský status off', () => {
    const mine = async () =>
      (
        (await call('get', '/me', 'test-customer').expect(200)).body as {
          profile: { documentStatuses: unknown[] }
        }
      ).profile.documentStatuses
    const memberships = () =>
      onJih((tx) => tx.customerGroupMembership.count({ where: { groupId: G.studenti, revokedAt: null } }))
    const grant = (customerId: string, body: object, identity: TestUsername = 'test-centre-admin') =>
      call('post', `/customers/${customerId}/group-memberships`, identity, body)
    const reasonsOf = async (bookingId: string) =>
      (
        (await call('post', '/reception/check-ins/lookup', 'test-reception', { bookingId }).expect(200)).body as {
          reasons: { kind: string }[]
        }
      ).reasons.map(({ kind }) => kind)

    it('hides a customer’s documents, leaves the rows, and shows them when on', async () => {
      const shown = await mine()
      expect(shown.length).toBeGreaterThan(0)
      const rows = await memberships()
      await setOff(CentreModuleEnum.STUDENT_STATUS)
      expect(await mine()).toEqual([])
      expect(await memberships()).toBe(rows)
      await setOff()
      expect(await mine()).toEqual(shown)
    })

    it('gives no reason for an expired document, and gives it when on', async () => {
      const { bookingId, profileId } = await booked(jihAt(addDays(today(), 2), '04:00'), 'confirmed_paid')
      await onJih((tx) =>
        membership(tx, {
          profileId,
          groupId: G.studenti,
          source: 'desk_verified',
          validFrom: addDays(today(), -100),
          validUntil: addDays(today(), -1),
        }),
      )
      expect(await reasonsOf(bookingId)).toEqual(['document_expired'])
      await setOff(CentreModuleEnum.STUDENT_STATUS)
      expect(await reasonsOf(bookingId)).toEqual([])
      await setOff()
      expect(await reasonsOf(bookingId)).toEqual(['document_expired'])
    })

    it('grants no document group, and grants a plain one', async () => {
      const profileId = await onJih((tx) =>
        deskProfile(tx, { firstName: 'Karel', lastName: 'Novotný', phoneE164: null }),
      )
      await setOff(CentreModuleEnum.STUDENT_STATUS)
      await expectModuleOff(grant(profileId, { groupId: G.studenti, validUntil: addDays(today(), 100) }))
      const plain = await grant(profileId, { groupId: G.seniori })
      expect({ status: plain.status, body: plain.status === 201 ? null : (plain.body as unknown) }).toEqual({
        status: 201,
        body: null,
      })
    })

    it('makes no group follow a document, by create or by edit, and makes a plain one', async () => {
      const groups = '/pricing/customer-groups'
      await setOff(CentreModuleEnum.STUDENT_STATUS)
      await expectModuleOff(
        call('post', groups, 'test-centre-admin', {
          name: unique('Skupina'),
          joinRule: 'desk_verified',
          validity: DOCUMENT_VALIDITY,
        }),
      )
      await expectModuleOff(
        call('patch', `${groups}/${G.seniori}`, 'test-centre-admin', { validity: DOCUMENT_VALIDITY }),
      )
      const plain = await call('post', groups, 'test-centre-admin', {
        name: unique('Skupina'),
        joinRule: 'desk_verified',
        validity: NO_VALIDITY,
      })
      expect(plain.status).toBe(201)
    })
  })

  describe('Rezervace off', () => {
    const draw = (passId: string, allowanceId: string) =>
      call('post', `/reception/passes/${passId}/draw`, 'test-reception', {
        allowanceId,
        uses: 1,
        clientRequestId: randomUUID(),
      })
    const squashBookable = () =>
      onJih((tx) => tx.activity.findUniqueOrThrow({ where: { id: ACT.squash }, select: { bookable: true } }))
    const bookableOf = (id: string) =>
      onJih((tx) => tx.activity.findUniqueOrThrow({ where: { id }, select: { bookable: true } }))
    const activities = '/catalogue/activities'
    const newActivity = (extra: object = {}) =>
      call('post', activities, 'test-centre-admin', { name: unique('Boulder'), slotMinutes: 60, ...extra })

    it('draws a bookable allowance at the desk, posts it, and leaves the activity as it was', async () => {
      const pass = await customerPass('Mix 8')
      const allowance = allowanceOf(pass, 'Squash')
      expect(allowance.bookable).toBe(true)
      const refused = await answerOf(draw(pass.id, allowance.id))
      expect(refused).toEqual({
        status: 409,
        body: { statusCode: 409, code: 'PASS_USE_NEEDS_BOOKING', message: 'Court time goes through a booking.' },
      })

      await setOff(CentreModuleEnum.RESERVATIONS)
      const postings = () =>
        onJih((tx) => tx.ledgerTransaction.count({ where: { kind: 'pass_settlement', centreId: JIH } }))
      const before = await postings()
      const res = await draw(pass.id, allowance.id)
      expect({ status: res.status, body: res.status === 200 ? null : (res.body as unknown) }).toEqual({
        status: 200,
        body: null,
      })
      const drawn = allowanceOf(res.body as HoldingPassDto, 'Squash')
      expect({ bookable: drawn.bookable, remaining: drawn.remaining }).toEqual({
        bookable: false,
        remaining: allowance.remaining - 1,
      })
      expect(await postings()).toBe(before + 1)
      expect(await squashBookable()).toEqual({ bookable: true })
      expect(allowanceOf(await customerPass('Mix 8'), 'Squash').bookable).toBe(false)

      await setOff()
      expect(allowanceOf(await customerPass('Mix 8'), 'Squash').bookable).toBe(true)
    })

    it('makes a new activity not bookable, and refuses to make one bookable', async () => {
      await setOff(CentreModuleEnum.RESERVATIONS)
      const made = await newActivity()
      expect(made.status).toBe(201)
      expect((made.body as { bookable: boolean }).bookable).toBe(false)
      const { id } = made.body as { id: string }
      expect(await bookableOf(id)).toEqual({ bookable: false })
      await expectModuleOff(newActivity({ bookable: true }))
      await expectModuleOff(call('patch', `${activities}/${id}`, 'test-centre-admin', { bookable: true }))
      await expectModuleOff(call('patch', `${activities}/${ACT.squash}`, 'test-centre-admin', { bookable: true }))
      expect(await bookableOf(ACT.squash)).toEqual({ bookable: true })
    })

    it('makes a new activity bookable when on, unless told otherwise', async () => {
      expect(((await newActivity()).body as { bookable: boolean }).bookable).toBe(true)
      expect(((await newActivity({ bookable: false })).body as { bookable: boolean }).bookable).toBe(false)
    })
  })
})
