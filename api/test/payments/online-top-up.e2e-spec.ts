import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { AppConfigService } from '../../src/config/app-config.service'
import {
  COMGATE_NOTIFY_PATH,
  MY_PAYMENTS_PATH,
  PAYMENT_CANCEL_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFRESH_PATH,
  PAYMENT_REFUNDS_PATH,
  PAYMENTS_PATH,
  REFUND_RESOLVE_PATH,
  REFUNDS_PATH,
  WALLET_ENTRIES_PATH,
  WALLET_PATH,
  WALLET_TOP_UPS_PATH,
} from '../../src/payments/config'
import { PaymentsCronModule } from '../../src/payments/cron/payments-cron.module'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
import { RefundSender } from '../../src/payments/refunds/refund-sender'
import { ModuleLiveKindEnum } from '../../src/platform/centres/module-live.port'
import { ModuleLiveReader } from '../../src/platform/centres/module-live.reader'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { creditAvailable, creditBalance } from '../../src/sales/ledger/balances'
import { creditMoveEntries, postLedger } from '../../src/sales/ledger/posting'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { CentreModuleEnum } from '../../src/tenancy/centre-modules'
import { createTestApp } from '../create-app'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { plantAnonymised, plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { postFixtureDebt } from '../utils/ledger.utils'
import { seedBookingSpec } from '../utils/my-bookings.utils'
import { expectSignedIn } from '../utils/security.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const JANA = PEOPLE_IDS.jihCustomer
const TRUSTED = PEOPLE_IDS.jihTrusted
const NOW = '2026-11-10T09:00:00.000Z'
const MINUTE = 60_000
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const TOP_UPS = centreUrl('jih', `/${WALLET_PATH}/${WALLET_TOP_UPS_PATH}`)
const mine = (paymentId: string) => centreUrl('jih', `/${MY_PAYMENTS_PATH}/${paymentId}`)

type Entries = [string, number][]

/** CRD-1 online (credit design §2.3, §5 examples A and G, plan C6): on the real gateway path against the fake. */
describe('Topping up credit online', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let clock = Date.parse(NOW)

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const server = () => app.getHttpServer()
  const topUp = (body: object, identity: TestUsername = 'test-customer', url = TOP_UPS) =>
    request(server()).post(url).set(getAuthHeader(identity)).send(body)
  const expectRefused = (res: request.Response, status: number, code: string) => {
    expect({ status: res.status, code: (res.body as { code?: string }).code }).toEqual({ status, code })
  }

  const started = async (amountMinor = 100000, identity: TestUsername = 'test-customer', channel = 'all') => {
    const res = await topUp({ amountMinor, channel }, identity)
    expect({ status: res.status, body: res.status === 201 ? null : (res.body as unknown) }).toEqual({
      status: 201,
      body: null,
    })
    const { paymentId, redirectUrl, holdExpiresAt } = res.body as {
      paymentId: string
      redirectUrl: string
      holdExpiresAt: string | null
    }
    const payment = await onJih((tx) =>
      tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { parts: true } }),
    )
    const [part] = payment.parts
    if (!part) throw new Error('A started top-up has its part.')
    return {
      paymentId,
      redirectUrl,
      holdExpiresAt,
      payment,
      transId: payment.providerTransactionId ?? '',
      orderId: part.orderId,
    }
  }
  /** The return page asks, past the 5 s between two asks. */
  const refresh = async (paymentId: string, identity: TestUsername = 'test-customer') => {
    clock += 6_000
    freezeDate(new Date(clock).toISOString())
    const res = await request(server())
      .post(`${mine(paymentId)}/${PAYMENT_REFRESH_PATH}`)
      .set(getAuthHeader(identity))
      .expect(200)
    return res.body as {
      status: string
      outcome: string
      topUp: boolean
      amountMinor: number
      documents: { kind: string; number: string }[]
    }
  }
  const paid = async (amountMinor = 100000, identity: TestUsername = 'test-customer') => {
    const start = await started(amountMinor, identity)
    comgateFake.pay(start.transId)
    const answer = await refresh(start.paymentId, identity)
    expect(answer.outcome).toBe('paid')
    return { ...start, answer }
  }

  const creditOf = (profileId: string) => onJih((tx) => creditBalance(tx, profileId))
  const ordersOf = (profileId: string) => onJih((tx) => tx.order.count({ where: { customerProfileId: profileId } }))
  const orderBalance = (orderId: string) =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: JIH, account: { kind: 'order', orderId } },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })
  const ledgerSum = () =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } })
      return Number(_sum.amountMinor ?? 0n)
    })
  const clearing = () =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: JIH, account: { kind: 'gateway_clearing' } },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })
  /** Every transaction touching the order, by kind, each with its sides in a fixed order. */
  const postingsOf = (orderId: string) =>
    onJih(async (tx) => {
      const rows = await tx.ledgerTransaction.findMany({
        where: { entries: { some: { account: { kind: 'order', orderId } } } },
        select: { kind: true, entries: { select: { amountMinor: true, account: { select: { kind: true } } } } },
      })
      return rows
        .map(({ kind, entries }) => ({
          kind,
          entries: entries
            .map(({ amountMinor, account }): Entries[number] => [account.kind, Number(amountMinor)])
            .sort(([a], [b]) => a.localeCompare(b)),
        }))
        .sort((a, b) => a.kind.localeCompare(b.kind) || (a.entries[0]?.[1] ?? 0) - (b.entries[0]?.[1] ?? 0))
    })
  const refundsOf = (paymentId: string) => onJih((tx) => tx.refund.findMany({ where: { paymentId } }))

  const setRules = (data: object, centreId: string = JIH) =>
    inCentre(db, centreId, (tx) => tx.centreSettings.update({ where: { centreId }, data }))
  const companyAt = (centreId: string) =>
    inCentre(db, centreId, (tx) => {
      const fields = {
        legalName: 'Sportcentrum s.r.o.',
        ico: '87654321',
        addressLines: ['Hlavní 1'],
        country: 'CZ' as const,
      }
      return tx.centreCompany.upsert({ where: { centreId }, create: { centreId, ...fields }, update: fields })
    })

  beforeAll(async () => {
    app = await createTestApp({ imports: [PaymentsCronModule] })
    db = await seedTestCentres(app)
    await seedBookingSpec(db)
    await seedDefaultNumberSeries(db)
    await companyAt(JIH)
    comgateFake.reset()
    await request(server())
      .put(centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`))
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
  })

  beforeEach(async () => {
    comgateFake.reset()
    clock = Date.parse(NOW)
    freezeDate(NOW)
    await setRules({
      creditTopUpPresetsMinor: [75000, 100000, 200000],
      creditCustomAmountAllowed: true,
      creditCustomMinMinor: 10000,
      creditCustomMaxMinor: 2000000,
    })
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    // No live payment leaks into the next case: there is at most one per profile.
    await onJih((tx) =>
      tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } }),
    )
    await db.refund.updateMany({ where: { status: { in: ['pending', 'sending'] } }, data: { status: 'needs_check' } })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('security', () => {
    it('401 without a token', async () => {
      await expectSignedIn(app, 'post', TOP_UPS)
    })

    it('whitelists the body: an extra property, no channel, a channel that is no channel, no amount', async () => {
      const extra = await topUp({ amountMinor: 100000, channel: 'all', profileId: TRUSTED }).expect(400)
      expect((extra.body as { details: string[] }).details).toEqual(['property profileId should not exist'])
      await topUp({ amountMinor: 100000 }).expect(400)
      await topUp({ amountMinor: 100000, channel: 'cash' }).expect(400)
      await topUp({ channel: 'all' }).expect(400)
      await topUp({ amountMinor: 0, channel: 'all' }).expect(400)
      await topUp({ amountMinor: 100.5, channel: 'all' }).expect(400)
    })

    it("another customer's payment answers 404 on each own-only route", async () => {
      const { paymentId } = await started()
      const other = getAuthHeader('test-customer-trusted')
      await request(server()).get(mine(paymentId)).set(other).expect(404)
      await request(server())
        .post(`${mine(paymentId)}/${PAYMENT_REFRESH_PATH}`)
        .set(other)
        .expect(404)
      await request(server())
        .post(`${mine(paymentId)}/${PAYMENT_CANCEL_PATH}`)
        .set(other)
        .expect(404)
    })
  })

  describe('[POST] /me/wallet/top-ups', () => {
    it('holds Kredit on while it is on the gateway page (centre modules design §5)', async () => {
      const unfinished = async () =>
        (await app.get(ModuleLiveReader).moduleLiveOf(JIH, CentreModuleEnum.CREDIT)).find(
          ({ kind }) => kind === ModuleLiveKindEnum.LIVE_PAYMENTS,
        )?.count ?? 0
      const before = await unfinished()
      await started()
      expect(await unfinished()).toBe(before + 1)
    })

    it('answers the gateway page and posts nothing before the money is here', async () => {
      const before = await creditOf(JANA)
      const { paymentId, redirectUrl, holdExpiresAt, payment, orderId, transId } = await started(75000)

      expect(redirectUrl).toContain(transId)
      expect(holdExpiresAt).toBeNull()
      expect(payment).toMatchObject({
        status: 'pending',
        tender: 'gateway',
        amountMinor: 75000,
        customerProfileId: JANA,
        heldOrderId: null,
        channel: 'all',
        creditReservedMinor: 0,
      })
      expect(await postingsOf(orderId)).toEqual([])
      expect(await creditOf(JANA)).toBe(before)
      const order = await onJih((tx) =>
        tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { lines: true, dueParts: true } }),
      )
      expect(order.lines).toEqual([
        expect.objectContaining({ kind: 'credit_top_up', quantity: 1, amountMinor: 75000, vatRateBp: 0 }),
      ])
      expect(order.dueParts).toEqual([expect.objectContaining({ purpose: 'charge', amountMinor: 75000 })])
      expect(order.createdByStaffId).toBeNull()
      const mineAnswer = await request(server()).get(mine(paymentId)).set(getAuthHeader('test-customer')).expect(200)
      expect(mineAnswer.body).toMatchObject({ topUp: true, outcome: 'pending', orderIds: [orderId], bookingIds: [] })
    })

    it('the gateway is told the label `Kredit <first 8 of the order>`, at most 16 characters', async () => {
      const { orderId, transId } = await started()
      const label = comgateFake.pay(transId)?.label ?? ''
      expect(label).toBe(`Kredit ${orderId.slice(0, 8)}`)
      expect(label.length).toBeLessThanOrEqual(16)
    })

    it('a preset, and any whole amount in the range, are accepted; one outside the rule is 400 with nothing written', async () => {
      const orders = await ordersOf(JANA)
      for (const amountMinor of [
        9900, // below the range
        2000100, // above it
        12350, // not a whole unit
      ])
        expectRefused(await topUp({ amountMinor, channel: 'all' }), 400, 'CREDIT_TOP_UP_AMOUNT_INVALID')
      expect(await ordersOf(JANA)).toBe(orders)
      await started(123400)
    })

    it('a preset alone is a rule too: custom off refuses another amount', async () => {
      await setRules({ creditCustomAmountAllowed: false })
      expectRefused(await topUp({ amountMinor: 123400, channel: 'all' }), 400, 'CREDIT_TOP_UP_AMOUNT_INVALID')
      await started(75000)
    })

    it('a centre that offers no top-ups refuses with 409', async () => {
      await setRules({ creditTopUpPresetsMinor: [], creditCustomAmountAllowed: false })
      expectRefused(await topUp({ amountMinor: 75000, channel: 'all' }), 409, 'CREDIT_TOP_UP_OFF')
    })

    it('a staff block refuses (the open question "Online sale paths", ADR-0064), and nothing is written', async () => {
      const orders = await ordersOf(TRUSTED)
      await onJih(async (tx) => {
        const { id: blockedByStaffId } = await tx.staffMember.findFirstOrThrow({ where: { centreId: JIH } })
        await tx.customerProfile.update({
          where: { id: TRUSTED },
          data: { blockedAt: new Date(NOW), blockReason: 'Testing.', blockedByStaffId },
        })
      })
      expectRefused(
        await topUp({ amountMinor: 75000, channel: 'all' }, 'test-customer-trusted'),
        409,
        'BOOKING_BLOCKED',
      )
      expect(await ordersOf(TRUSTED)).toBe(orders)
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: TRUSTED },
          data: { blockedAt: null, blockReason: null, blockedByStaffId: null },
        }),
      )
    })

    it('a debtor may top up: new credit is a way out of the debt (§15.1, 18)', async () => {
      await onJih(async (tx) => {
        const { id: orderId, dueParts } = await tx.order.create({
          data: {
            centreId: JIH,
            customerProfileId: TRUSTED,
            currency: 'CZK',
            dueParts: {
              create: [{ seq: 1, purpose: 'charge', amountMinor: 5000, dueAt: new Date('2026-11-01T09:00:00Z') }],
            },
          },
          select: { id: true, dueParts: { select: { id: true } } },
        })
        await postFixtureDebt(tx, { id: dueParts[0]?.id ?? '', orderId, amountMinor: 5000 })
      })
      const wallet = await request(server())
        .get(centreUrl('jih', `/${WALLET_PATH}`))
        .set(getAuthHeader('test-customer-trusted'))
        .expect(200)
      expect((wallet.body as { debtMinor: number }).debtMinor).toBe(5000)
      await started(75000, 'test-customer-trusted')
    })

    it('a second live payment of the profile is 409 with the live one, and writes no second order', async () => {
      const { paymentId } = await started()
      const orders = await ordersOf(JANA)
      const res = await topUp({ amountMinor: 75000, channel: 'all' })
      expectRefused(res, 409, 'PAYMENT_IN_PROGRESS')
      expect((res.body as { details: string[] }).details).toEqual([paymentId])
      expect(await ordersOf(JANA)).toBe(orders)
    })

    it('a gateway that fails to create is 502 and a `failed` payment, posts nothing, and leaves the way open', async () => {
      const before = await creditOf(JANA)
      comgateFake.failNextCreate()
      const res = await topUp({ amountMinor: 75000, channel: 'all' })
      expectRefused(res, 502, 'GATEWAY_UNAVAILABLE')
      const failed = await onJih((tx) =>
        tx.payment.findFirstOrThrow({
          where: { customerProfileId: JANA, status: 'failed' },
          orderBy: { createdAt: 'desc' },
          include: { parts: true },
        }),
      )
      expect(await postingsOf(failed.parts[0]?.orderId ?? '')).toEqual([])
      expect(await creditOf(JANA)).toBe(before)
      await started(75000)
    })

    it('a customer with no e-mail or phone is refused: the gateway needs one, and the wallet says so', async () => {
      const contact = await onJih((tx) =>
        tx.customerProfile.findUniqueOrThrow({
          where: { id: TRUSTED },
          select: { emailNormalized: true, phoneE164: true },
        }),
      )
      await onJih((tx) =>
        tx.customerProfile.update({ where: { id: TRUSTED }, data: { emailNormalized: null, phoneE164: null } }),
      )
      const orders = await ordersOf(TRUSTED)
      expectRefused(
        await topUp({ amountMinor: 75000, channel: 'all' }, 'test-customer-trusted'),
        409,
        'PAYMENT_METHOD_UNAVAILABLE',
      )
      expect(await ordersOf(TRUSTED)).toBe(orders)
      const wallet = await request(server())
        .get(centreUrl('jih', `/${WALLET_PATH}`))
        .set(getAuthHeader('test-customer-trusted'))
        .expect(200)
      expect((wallet.body as { topUp: { online: boolean } }).topUp.online).toBe(false)
      await onJih((tx) => tx.customerProfile.update({ where: { id: TRUSTED }, data: contact }))
    })

    it('sever has no gateway: 409, nothing written, and its wallet offers only the desk (CRD-3)', async () => {
      await companyAt(SEVER)
      await setRules({ creditTopUpPresetsMinor: [5000] }, SEVER)
      const url = centreUrl('sever', `/${WALLET_PATH}/${WALLET_TOP_UPS_PATH}`)
      expectRefused(
        await topUp({ amountMinor: 5000, channel: 'all' }, 'test-customer', url),
        409,
        'PAYMENT_METHOD_UNAVAILABLE',
      )
      const wallet = await request(server())
        .get(centreUrl('sever', `/${WALLET_PATH}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect((wallet.body as { topUp: { online: boolean } }).topUp.online).toBe(false)
      expect(
        await inCentre(db, SEVER, (tx) =>
          tx.order.count({ where: { centreId: SEVER, lines: { some: { kind: 'credit_top_up' } } } }),
        ),
      ).toBe(0)
    })
  })

  describe('when the money arrives', () => {
    it('worked example A through `refresh`: charge, then the money, order at 0, and no refund (Review Focus 2)', async () => {
      const before = await creditOf(JANA)
      const { paymentId, orderId, answer } = await paid(100000)

      expect(answer).toMatchObject({ status: 'paid', outcome: 'paid', topUp: true, amountMinor: 100000 })
      expect(await postingsOf(orderId)).toEqual([
        {
          kind: 'credit_top_up',
          entries: [
            ['customer_credit', -100000],
            ['order', 100000],
          ],
        },
        {
          kind: 'payment',
          entries: [
            ['gateway_clearing', 100000],
            ['order', -100000],
          ],
        },
      ])
      expect(await orderBalance(orderId)).toBe(0)
      expect(await creditOf(JANA)).toBe(before + 100000)
      expect(await refundsOf(paymentId)).toEqual([])
      expect(await ledgerSum()).toBe(0)
    })

    it('the wallet reads it: balance up and the top-up the newest row, by its method', async () => {
      const wallet = () =>
        request(server())
          .get(centreUrl('jih', `/${WALLET_PATH}`))
          .set(getAuthHeader('test-customer'))
          .expect(200)
      const { balanceMinor: before } = (await wallet()).body as { balanceMinor: number }
      const start = await started(75000, 'test-customer', 'google_pay')
      comgateFake.pay(start.transId)
      await refresh(start.paymentId)

      expect((await wallet()).body).toMatchObject({ balanceMinor: before + 75000, availableMinor: before + 75000 })
      const entries = await request(server())
        .get(centreUrl('jih', `/${WALLET_PATH}/${WALLET_ENTRIES_PATH}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      const newest = (entries.body as { data: { kind: string; method: string; amountMinor: number }[] }).data[0]
      expect(newest).toMatchObject({ kind: 'top_up', method: 'google_pay', amountMinor: 75000 })
    })

    it('a duplicate push posts once', async () => {
      const before = await creditOf(JANA)
      const { paymentId, orderId, transId } = await started(75000)
      const fake = comgateFake.pay(transId)
      if (!fake) throw new Error('The fake knows no such payment.')
      const push = () =>
        request(server())
          .post(centreUrl('jih', `/${COMGATE_NOTIFY_PATH}`))
          .send(comgateFake.notificationOf(fake))
          .expect(200)

      await push()
      await push()
      await app.get(PaymentConfirmer, { strict: false }).sync(JIH, paymentId, 'reconcile')

      expect((await postingsOf(orderId)).map(({ kind }) => kind)).toEqual(['credit_top_up', 'payment'])
      expect(await creditOf(JANA)).toBe(before + 75000)
      expect(await onJih((tx) => tx.billingDocument.count({ where: { paymentId } }))).toBe(1)
    })

    it('`PAID` after a local `cancelled` credits the customer: a top-up has no late money', async () => {
      const before = await creditOf(JANA)
      const { paymentId, orderId, transId } = await started(75000)
      const cancelled = await request(server())
        .post(`${mine(paymentId)}/${PAYMENT_CANCEL_PATH}`)
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect(cancelled.body).toMatchObject({ status: 'cancelled', outcome: 'cancelled', topUp: true })

      comgateFake.payLate(transId)
      const answer = await refresh(paymentId)

      expect(answer).toMatchObject({ status: 'paid', outcome: 'paid' })
      expect(await creditOf(JANA)).toBe(before + 75000)
      expect(await refundsOf(paymentId)).toEqual([])
      expect(await orderBalance(orderId)).toBe(0)
    })

    describe('after the holder was anonymised', () => {
      /** The attempt's order and payment on a profile an erasure left: the CHECK takes no name on one. */
      const onAnonymised = (paymentId: string, orderId: string) =>
        onJih(async (tx) => {
          const ghost = await plantAnonymised(tx, JIH, new Date(NOW))
          await tx.order.update({ where: { id: orderId }, data: { customerProfileId: ghost } })
          await tx.payment.update({ where: { id: paymentId }, data: { customerProfileId: ghost } })
          return ghost
        })

      it.each(['cancelled', 'failed'] as const)(
        '`PAID` on a %s top-up credits nobody: the gateway money goes back by itself',
        async (status) => {
          const { paymentId, orderId, transId } = await started(75000)
          await onJih((tx) => tx.payment.update({ where: { id: paymentId }, data: { status } }))
          const ghost = await onAnonymised(paymentId, orderId)

          comgateFake.pay(transId)
          await app.get(PaymentConfirmer, { strict: false }).sync(JIH, paymentId, 'reconcile')

          expect(await creditOf(ghost)).toBe(0)
          expect(await refundsOf(paymentId)).toEqual([
            expect.objectContaining({
              reason: 'payment_too_late',
              target: 'original_method',
              tender: 'gateway',
              amountMinor: 75000,
            }),
          ])
          expect(await orderBalance(orderId)).toBe(0)
          const charges = await onJih((tx) =>
            tx.ledgerEntry.count({ where: { transaction: { kind: 'credit_top_up' }, account: { orderId } } }),
          )
          expect(charges).toBe(0)
        },
      )
    })

    it('a cancelled attempt leaves no account, owes 0, and blocks nothing', async () => {
      const before = await creditOf(JANA)
      const owedBefore = await onJih((tx) =>
        app.get<Settlement>(SETTLEMENT).owedPastDue(tx, JANA, new Date(Date.parse(NOW) + 60 * MINUTE)),
      )
      const { paymentId, orderId, transId } = await started(75000)
      comgateFake.cancelByPayer(transId)

      const answer = await refresh(paymentId)

      expect(answer).toMatchObject({ status: 'cancelled', outcome: 'cancelled' })
      expect(await onJih((tx) => tx.ledgerAccount.count({ where: { orderId } }))).toBe(0)
      expect(await creditOf(JANA)).toBe(before)
      expect(
        await onJih((tx) =>
          app.get<Settlement>(SETTLEMENT).owedPastDue(tx, JANA, new Date(Date.parse(NOW) + 60 * MINUTE)),
        ),
      ).toBe(owedBefore)
      await started(75000)
    })

    it('a test-mode top-up gets a `TEST-…` receipt, and the amount is on it as a whole', async () => {
      const { answer } = await paid(75000)
      expect(answer.documents).toEqual([
        expect.objectContaining({ kind: 'receipt', number: expect.stringMatching(/^TEST-/) as string }),
      ])
    })

    it('a top-up paid after a merge lands on the survivor (Review Focus 6)', async () => {
      const { id: survivor } = await onJih((tx) =>
        tx.customerProfile.create({ data: { centreId: JIH, language: 'cs' }, select: { id: true } }),
      )
      const before = await creditOf(TRUSTED)
      const { paymentId, transId, orderId } = await started(75000, 'test-customer-trusted')
      // A profile with a login is never merged away (customer_profile_merge), so the link goes first, then the merge.
      const { userAccountId } = await onJih((tx) => tx.customerProfile.findUniqueOrThrow({ where: { id: TRUSTED } }))
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: TRUSTED },
          data: { userAccountId: null, mergedIntoId: survivor, mergedAt: new Date(NOW) },
        }),
      )
      comgateFake.pay(transId)

      await app.get(PaymentConfirmer, { strict: false }).sync(JIH, paymentId, 'reconcile')
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: TRUSTED },
          data: { userAccountId, mergedIntoId: null, mergedAt: null },
        }),
      )

      expect({ duplicate: await creditOf(TRUSTED), survivor: await creditOf(survivor) }).toEqual({
        duplicate: before,
        survivor: 75000,
      })
      expect(await orderBalance(orderId)).toBe(0)
      expect(await refundsOf(paymentId)).toEqual([])
    })
  })

  /** A mistaken top-up, refunded through the gateway (§5, example G). A wrong half here leaves neither credit nor money. */
  describe('worked example G: a gateway refund of a top-up', () => {
    const askRefund = async (paymentId: string, amountMinor: number): Promise<string> => {
      const res = await request(server())
        .post(centreUrl('jih', `/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`))
        .set(getAuthHeader('test-reception-refund'))
        .send({ clientRequestId: randomUUID(), amountMinor, target: 'original_method', reason: 'customer_request' })
      expect({ status: res.status, body: res.status === 201 ? null : (res.body as unknown) }).toEqual({
        status: 201,
        body: null,
      })
      return (res.body as { id: string }[])[0]?.id ?? ''
    }
    const runSender = () => app.get(RefundSender, { strict: false }).run(JIH, new Date(clock + MINUTE))
    const statusOf = async (refundId: string) =>
      (await onJih((tx) => tx.refund.findUniqueOrThrow({ where: { id: refundId } }))).status
    const resolve = (refundId: string, outcome: string) =>
      request(server())
        .post(centreUrl('jih', `/${REFUNDS_PATH}/${refundId}/${REFUND_RESOLVE_PATH}`))
        .set(getAuthHeader('test-reception-refund'))
        .send({ outcome })
        .expect(200)

    const refundedOf = async (amountMinor: number) => {
      const before = await creditOf(JANA)
      const clearingBefore = await clearing()
      const { paymentId, orderId } = await paid(amountMinor)
      const refundId = await askRefund(paymentId, amountMinor)
      return { before, clearingBefore, paymentId, orderId, refundId }
    }
    /** The refund and its undoing of the charge, as the table of example G has them, up to where the refund stands. */
    const REQUESTED = (amountMinor: number) => [
      {
        kind: 'credit_top_up',
        entries: [
          ['customer_credit', -amountMinor],
          ['order', amountMinor],
        ],
      },
      {
        kind: 'credit_top_up',
        entries: [
          ['customer_credit', amountMinor],
          ['order', -amountMinor],
        ],
      },
      {
        kind: 'payment',
        entries: [
          ['gateway_clearing', amountMinor],
          ['order', -amountMinor],
        ],
      },
      {
        kind: 'refund',
        entries: [
          ['gateway_clearing', -amountMinor],
          ['order', amountMinor],
        ],
      },
    ]

    it('`pending` takes the credit down at once; sent and `accepted` it stays down, with a credit note', async () => {
      const { before, clearingBefore, orderId, refundId } = await refundedOf(200000)

      expect(await statusOf(refundId)).toBe('pending')
      expect(await creditOf(JANA)).toBe(before)
      expect(await postingsOf(orderId)).toEqual(REQUESTED(200000))
      expect(await orderBalance(orderId)).toBe(0)

      await runSender()

      expect(await statusOf(refundId)).toBe('accepted')
      expect(await creditOf(JANA)).toBe(before)
      expect(await orderBalance(orderId)).toBe(0)
      expect(await clearing()).toBe(clearingBefore)
      expect(await onJih((tx) => tx.billingDocument.count({ where: { refundId, kind: 'credit_note' } }))).toBe(1)
      expect(await ledgerSum()).toBe(0)
    })

    it('`failed` by 1402 restores the credit and leaves the order at 0 (Review Focus 3)', async () => {
      const { before, clearingBefore, orderId, refundId } = await refundedOf(200000)
      comgateFake.answerNextRefund('1402')

      await runSender()

      expect(await statusOf(refundId)).toBe('failed')
      expect(await creditOf(JANA)).toBe(before + 200000)
      expect(await orderBalance(orderId)).toBe(0)
      expect(await clearing()).toBe(clearingBefore + 200000)
      expect(await ledgerSum()).toBe(0)
      expect(await postingsOf(orderId)).toEqual(
        [
          ...REQUESTED(200000).slice(0, 2),
          {
            kind: 'credit_top_up',
            entries: [
              ['customer_credit', -200000],
              ['order', 200000],
            ],
          },
          ...REQUESTED(200000).slice(2),
          {
            kind: 'refund',
            entries: [
              ['gateway_clearing', 200000],
              ['order', -200000],
            ],
          },
        ].sort((a, b) => a.kind.localeCompare(b.kind) || (a.entries[0]?.[1] as number) - (b.entries[0]?.[1] as number)),
      )
    })

    it('`failed` by `resolve` from `accepted` restores it just the same', async () => {
      const { before, clearingBefore, orderId, refundId } = await refundedOf(200000)
      await runSender()
      expect(await statusOf(refundId)).toBe('accepted')
      expect(await creditOf(JANA)).toBe(before)

      await resolve(refundId, 'failed')

      expect(await statusOf(refundId)).toBe('failed')
      expect(await creditOf(JANA)).toBe(before + 200000)
      expect(await orderBalance(orderId)).toBe(0)
      expect(await clearing()).toBe(clearingBefore + 200000)
      expect(await ledgerSum()).toBe(0)
    })

    it('`needs_check` holds the credit down until a person resolves it, either way', async () => {
      const failing = await refundedOf(100000)
      comgateFake.answerNextRefund('unknown')
      await runSender()
      expect(await statusOf(failing.refundId)).toBe('needs_check')
      expect(await creditOf(JANA)).toBe(failing.before)
      await resolve(failing.refundId, 'failed')
      expect(await creditOf(JANA)).toBe(failing.before + 100000)
      expect(await orderBalance(failing.orderId)).toBe(0)

      const accepting = await refundedOf(75000)
      comgateFake.answerNextRefund('unknown')
      await runSender()
      expect(await statusOf(accepting.refundId)).toBe('needs_check')
      await resolve(accepting.refundId, 'accepted')
      expect(await statusOf(accepting.refundId)).toBe('accepted')
      expect(await creditOf(JANA)).toBe(accepting.before)
      expect(await orderBalance(accepting.orderId)).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })
  })

  /** §2.9: what a test-mode top-up left must not pay for a real court, or leave the drawer, once the centre is live. */
  describe('test money at the switch to live (worked example H, Review Focus 4)', () => {
    const GATEWAY_URL = centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`)
    const switchMode = (testMode: boolean) =>
      request(server()).patch(`${GATEWAY_URL}/mode`).set(getAuthHeader('test-centre-admin')).send({ testMode })
    const allowLive = () => {
      const config = app.get(AppConfigService)
      const { payments } = config
      jest.spyOn(config, 'payments', 'get').mockReturnValue({ ...payments, liveAllowed: true })
    }
    const voidedAtOf = async (paymentId: string) =>
      (await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))).testCreditVoidedAt
    /** The gateway's audit values written since this case began: the frozen clock gives them no usable order. */
    let auditSeen: bigint[] = []
    const auditIds = () =>
      onJih(async (tx) =>
        (
          await tx.auditLogEntry.findMany({
            where: { centreId: JIH, entityType: 'PaymentGatewayAccount' },
            select: { id: true },
          })
        ).map(({ id }) => id),
      )
    const newAudits = () =>
      onJih(async (tx) =>
        (
          await tx.auditLogEntry.findMany({
            where: { centreId: JIH, entityType: 'PaymentGatewayAccount', id: { notIn: auditSeen } },
            select: { newValues: true },
          })
        ).map(({ newValues }) => newValues),
      )
    const debt = (amountMinor: number) =>
      onJih(async (tx) => {
        const { id: orderId } = await tx.order.create({
          data: { centreId: JIH, customerProfileId: JANA, currency: 'CZK' },
        })
        const part = await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId,
            seq: 1,
            purpose: 'fee',
            amountMinor,
            dueAt: new Date(Date.parse(NOW) - 86_400_000),
          },
        })
        await postFixtureDebt(tx, part)
      })
    const spendOnDebt = (expectedMinor: number) =>
      request(server())
        .post(centreUrl('jih', '/me/debts/credit-spend'))
        .set(getAuthHeader('test-customer'))
        .send({ expectedMinor })
    const available = () => onJih((tx) => creditAvailable(tx, JANA, new Date(Date.now())))

    beforeEach(async () => {
      auditSeen = await auditIds()
      // Each case starts on a centre in test mode with no test money from another case.
      const { centreId } = await onJih((tx) =>
        tx.paymentGatewayAccount.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null } }),
      )
      await onJih((tx) =>
        tx.paymentGatewayAccount.updateMany({ where: { centreId }, data: { testMode: true, wentLiveAt: null } }),
      )
      await onJih((tx) =>
        tx.payment.updateMany({
          where: { centreId: JIH, testMode: true },
          data: { testCreditVoidedAt: new Date(NOW) },
        }),
      )
      await onJih(async (tx) => {
        for (const profileId of [JANA, TRUSTED])
          await plantCredit(tx, profileId, 0 - (await creditBalance(tx, profileId)), new Date(NOW))
      })
    })

    it('example H: 500 topped up, 200 spent: reverses 300, the balance 0, the order nets 0, and it stamps', async () => {
      const { paymentId, orderId } = await paid(50000)
      await debt(20000)
      await spendOnDebt(20000).expect(201)
      expect(await creditOf(JANA)).toBe(30000)

      allowLive()
      const res = await switchMode(false).expect(200)
      expect(res.body).toMatchObject({ account: { testMode: false } })

      expect(await creditOf(JANA)).toBe(0)
      expect(await voidedAtOf(paymentId)).not.toBeNull()
      expect(await postingsOf(orderId)).toEqual([
        {
          kind: 'credit_top_up',
          entries: [
            ['customer_credit', -50000],
            ['order', 50000],
          ],
        },
        {
          kind: 'credit_top_up',
          entries: [
            ['customer_credit', 30000],
            ['order', -30000],
          ],
        },
        {
          kind: 'payment',
          entries: [
            ['gateway_clearing', -30000],
            ['order', 30000],
          ],
        },
        {
          kind: 'payment',
          entries: [
            ['gateway_clearing', 50000],
            ['order', -50000],
          ],
        },
      ])
      expect(await orderBalance(orderId)).toBe(0)
      expect(await ledgerSum()).toBe(0)
      expect(await newAudits()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ testMode: false, testCreditVoidedMinor: 30000, testCreditVoidedCount: 1 }),
        ]),
      )
      // The test receipt stays as it is, with its TEST number and no series.
      const documents = await onJih((tx) => tx.billingDocument.findMany({ where: { paymentId } }))
      expect(documents).toEqual([expect.objectContaining({ testMode: true, numberSeriesId: null })])

      // A real booking cannot draw it.
      await debt(10000)
      const refused = await spendOnDebt(10000).expect(409)
      expect(refused.body).toMatchObject({ code: 'CREDIT_CHANGED', details: ['0'] })
    })

    it('is idempotent: saving live again writes nothing, and the one switch is what the audit reads', async () => {
      const { paymentId } = await paid(50000)
      allowLive()
      await switchMode(false).expect(200)
      const voidedAt = await voidedAtOf(paymentId)
      expect(await creditOf(JANA)).toBe(0)
      const entries = () => onJih((tx) => tx.ledgerEntry.count({ where: { centreId: JIH } }))
      const before = await entries()
      await switchMode(false).expect(200)
      expect(await entries()).toBe(before)
      expect(await voidedAtOf(paymentId)).toEqual(voidedAt)
      expect(await newAudits()).toEqual(
        expect.arrayContaining([expect.objectContaining({ testCreditVoidedMinor: 50000, testCreditVoidedCount: 1 })]),
      )
    })

    it('on a merged profile: the money moved to the survivor, and it is taken from there', async () => {
      const { id: survivor } = await onJih((tx) =>
        tx.customerProfile.create({ data: { centreId: JIH, language: 'cs' }, select: { id: true } }),
      )
      const { paymentId, orderId } = await paid(75000, 'test-customer-trusted')
      const { userAccountId } = await onJih((tx) => tx.customerProfile.findUniqueOrThrow({ where: { id: TRUSTED } }))
      await onJih(async (tx) => {
        await postLedger(tx, {
          kind: 'profile_merge',
          actor: { kind: 'system', staffId: null },
          occurredAt: new Date(NOW),
          entries: creditMoveEntries(TRUSTED, survivor, 75000),
        })
        await tx.customerProfile.update({
          where: { id: TRUSTED },
          data: { userAccountId: null, mergedIntoId: survivor, mergedAt: new Date(NOW) },
        })
      })
      allowLive()
      await switchMode(false).expect(200)
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: TRUSTED },
          data: { userAccountId, mergedIntoId: null, mergedAt: null },
        }),
      )
      expect({ duplicate: await creditOf(TRUSTED), survivor: await creditOf(survivor) }).toEqual({
        duplicate: 0,
        survivor: 0,
      })
      expect(await voidedAtOf(paymentId)).not.toBeNull()
      expect(await orderBalance(orderId)).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })

    it('a real payment in flight keeps what it reserves, and the rest goes; a test one reserves nothing here', async () => {
      const { paymentId } = await paid(50000)
      const { id: accountId } = await onJih((tx) =>
        tx.paymentGatewayAccount.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null } }),
      )
      await onJih((tx) =>
        tx.payment.create({
          data: {
            centreId: JIH,
            customerProfileId: JANA,
            gatewayAccountId: accountId,
            provider: 'comgate',
            tender: 'gateway',
            status: 'pending',
            amountMinor: 100,
            currency: 'CZK',
            testMode: false,
            creditReservedMinor: 20000,
          },
        }),
      )
      allowLive()
      await switchMode(false).expect(200)
      expect(await creditOf(JANA)).toBe(20000)
      expect(await available()).toBe(0)
      expect(await voidedAtOf(paymentId)).not.toBeNull()
    })

    it('a refunded share is not voided twice: real money beside it stays', async () => {
      const { paymentId, orderId } = await paid(75000)
      const askRefund = await request(server())
        .post(centreUrl('jih', `/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`))
        .set(getAuthHeader('test-reception-refund'))
        .send({
          clientRequestId: randomUUID(),
          amountMinor: 25000,
          target: 'original_method',
          reason: 'customer_request',
        })
        .expect(201)
      expect(askRefund.body).toHaveLength(1)
      await onJih((tx) => plantCredit(tx, JANA, 100000, new Date(NOW)))
      expect(await creditOf(JANA)).toBe(150000)
      allowLive()
      await switchMode(false).expect(200)
      expect(await creditOf(JANA)).toBe(100000)
      expect(await orderBalance(orderId)).toBe(0)
      expect(await newAudits()).toEqual(
        expect.arrayContaining([expect.objectContaining({ testCreditVoidedMinor: 50000 })]),
      )
    })

    it('a test payment that lands after the switch is voided as it lands: no credit, no surplus refund', async () => {
      const { paymentId, transId, orderId } = await started(75000)
      allowLive()
      await switchMode(false).expect(200)
      expect(await voidedAtOf(paymentId)).toBeNull()
      comgateFake.pay(transId)
      await app.get(PaymentConfirmer, { strict: false }).sync(JIH, paymentId, 'reconcile')
      expect(await creditOf(JANA)).toBe(0)
      expect(await voidedAtOf(paymentId)).not.toBeNull()
      expect(await refundsOf(paymentId)).toEqual([])
      expect(await orderBalance(orderId)).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })

    it('a test top-up paid while still on test stays credit, and nothing is stamped', async () => {
      const { paymentId } = await paid(50000)
      expect(await creditOf(JANA)).toBe(50000)
      expect(await voidedAtOf(paymentId)).toBeNull()
    })
  })
})
