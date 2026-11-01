import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { BOOKINGS_PATH, CANCEL_PATH, MY_BOOKINGS_PATH, NO_SHOW_PATH, RECEPTION_PATH } from '../../src/booking/config'
import { RECEPTION_PAYMENTS_PATH } from '../../src/payments/config'
import { creditBalance } from '../../src/sales/ledger/balances'
import { jih, NOW } from '../products/code-fixtures'
import { tenderFixtures } from '../products/tender-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { freezeDate } from '../utils/clock.utils'
import { clearCentreLedger } from '../utils/ledger.utils'
import { bookingSpecApp, court, freeTheCourts, JIH, JIH_TIERS, setJihTiers } from '../utils/my-bookings.utils'

export const CUSTOMER = PEOPLE_IDS.jihCustomer
export const SQUASH = CATALOGUE_IDS.activities.squash
const RAKETA = 'ca7a0000-0000-4000-8000-000000030001'
/** Squash on Thursday at 10:00, as test-customer is priced. */
export const COURT_MINOR = 22_000
export const RAKETA_MINOR = 5_000
/** The court starts at 09:00Z on 12 November: 13 h before is the 25 % tier, 11 h before the 50 % one. */
export const AT_25_PERCENT = '2026-11-11T20:00:00.000Z'
export const AT_50_PERCENT = '2026-11-11T22:00:00.000Z'
export const AFTER_START = '2026-11-12T09:30:00.000Z'
export const REASON = { target: 'original_method', reason: 'customer_request' } as const

let codes = 0
export const nextCode = () => {
  codes += 1
  return `AAAA-BBBB-CCCC-${String(codes).padStart(4, '0')}`
}

/** The real app and what the suites of passes design §5 read: previews, the actions, and the balances they leave. */
export async function tenderEndFixtures() {
  const { app, db } = await bookingSpecApp()
  const f = tenderFixtures(app, db)
  const customer = f.as('test-customer')
  await f.completeCompany()
  const server = () => app.getHttpServer()
  const onJih = f.onJih
  const reception = (id: string) => jih(`/${RECEPTION_PATH}/${BOOKINGS_PATH}/${id}`)

  const reset = async () => {
    freezeDate(NOW)
    await onJih(async (tx) => {
      await freeTheCourts(tx)
      await tx.codeAttempt.deleteMany({ where: { centreId: JIH } })
      await tx.passUse.deleteMany({ where: { centreId: JIH } })
      await tx.payment.deleteMany({ where: { centreId: JIH, tender: 'gateway' } })
      await clearCentreLedger(tx, JIH)
      await setJihTiers(tx, JIH_TIERS)
    })
  }

  const sumOf = async (where: object): Promise<number> =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: JIH, ...where },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0)
    })
  const orderBalance = (bookingId: string) => sumOf({ bookingId, account: { kind: 'order' } })
  /** Negative is earned. Sold passes and vouchers earn nothing, so this is the bookings' own. */
  const revenue = () => sumOf({ account: { kind: 'revenue' } })
  const passBalance = async (passId: string) => 0 - (await sumOf({ account: { passId } }))
  const voucherLeft = async (giftVoucherId: string) => 0 - (await sumOf({ account: { giftVoucherId } }))
  const creditOf = (profileId: string) => onJih((tx) => creditBalance(tx, profileId))
  const remainingOn = (passId: string): Promise<number> =>
    onJih(async (tx) => {
      const allowance = await tx.passAllowance.findFirstOrThrow({
        where: { passId, activityId: SQUASH },
        select: { usesGranted: true, uses: { select: { delta: true } } },
      })
      return allowance.uses.reduce((sum, use) => sum + use.delta, allowance.usesGranted)
    })
  const usesOf = (bookingId: string) =>
    onJih((tx) =>
      tx.passUse.findMany({
        where: { bookingId },
        select: { kind: true, delta: true, actorKind: true },
        orderBy: { id: 'asc' },
      }),
    )
  const refundsOf = (bookingId: string) =>
    onJih((tx) =>
      tx.refund.findMany({
        where: { bookingId },
        select: { amountMinor: true, target: true, tender: true, status: true, paymentId: true },
        orderBy: { id: 'asc' },
      }),
    )
  const statusOf = (id: string) =>
    onJih(async (tx) => {
      const { status } = await tx.booking.findUniqueOrThrow({ where: { id }, select: { status: true } })
      return status
    })

  /** Mix 8's Squash, with `left` uses still on it. */
  const leaveUses = (passId: string, left: number) =>
    onJih(async (tx) => {
      const { id } = await tx.passAllowance.findFirstOrThrow({
        where: { passId, activityId: SQUASH },
        select: { id: true },
      })
      await tx.passUse.create({
        data: {
          centreId: JIH,
          allowanceId: id,
          actorKind: 'system',
          kind: 'adjustment',
          delta: left - 5,
          reason: 'recording_error',
        },
      })
    })

  /** A confirmed court, as the checkout left it: its id and order. */
  const checkedOut = async (
    choice: Parameters<typeof customer.checkout>[1],
    remainder: string,
    n = 2,
    minutes?: number,
  ) => {
    const { bookingIds, orderId, res } = await customer.checkout(
      [{ n, ...(minutes === undefined ? {} : { minutes }) }],
      choice,
      remainder,
    )
    expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
    const [id] = bookingIds
    if (id === undefined) throw new Error('A checkout of one court has one booking.')
    return { id, orderId }
  }

  /** E6: a court on the pass, its racket left for the desk. */
  const passWithAddOn = async (passId: string) => {
    const addOns = [{ addOnId: RAKETA, quantity: 1 }]
    const priced = await request(server())
      .post(jih('/booking/price'))
      .set(getAuthHeader('test-customer'))
      .send({
        activityId: SQUASH,
        startsAt: new Date('2026-11-12T09:00:00.000Z').toISOString(),
        minutes: 60,
        courts: [{ resourceId: court(2), addOns }],
        passId,
      })
      .expect(200)
    const { orderId, bookingIds } = await customer.hold([{ n: 2 }])
    const [id = ''] = bookingIds
    const res = await customer.confirm(orderId, {
      remainder: 'pay_later',
      addOns: [{ bookingId: id, ...addOns[0] }],
      expectedFingerprint: priced.body.fingerprint,
      expectedRemainderMinor: priced.body.remainderMinor,
      pass: { passId, expectedUses: priced.body.pass.usesNeeded },
    })
    expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
    return { id, orderId }
  }

  /** Money taken at the desk on the booking's charge part. */
  const takeAtDesk = async (
    bookingId: string,
    tender: 'cash' | 'card_terminal' | 'voucher',
    amountMinor: number,
    code?: string,
  ) => {
    const duePartId = await onJih(async (tx) => {
      const { orderId } = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { orderId: true } })
      const part = await tx.orderDuePart.findFirstOrThrow({
        where: { orderId, purpose: 'charge' },
        select: { id: true },
      })
      return part.id
    })
    const res = await request(server())
      .post(jih(`/${RECEPTION_PAYMENTS_PATH}`))
      .set(getAuthHeader('test-reception'))
      .send({
        clientRequestId: randomUUID(),
        items: [{ duePartId, bookingId, amountMinor }],
        tenders: [
          {
            tender,
            amountMinor,
            ...(tender === 'cash' ? { tenderedMinor: amountMinor } : {}),
            ...(code === undefined ? {} : { code }),
          },
        ],
      })
    expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
  }

  const panel = async (id: string, identity: TestUsername = 'test-reception') =>
    (await request(server()).get(reception(id)).set(getAuthHeader(identity)).expect(200)).body
  const myBooking = async (id: string) =>
    (
      await request(server())
        .get(jih(`/${MY_BOOKINGS_PATH}/${id}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
    ).body
  const cancelAsCustomer = (id: string, expectedFeeMinor: number) =>
    request(server())
      .post(jih(`/${MY_BOOKINGS_PATH}/${id}/${CANCEL_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({ expectedFeeMinor })
  /** The panel's version and fee, sent back as they were shown. */
  const staffEnd = async (
    id: string,
    action: typeof CANCEL_PATH | typeof NO_SHOW_PATH,
    extra: object = {},
    identity: TestUsername = 'test-reception-refund',
  ) => {
    const shown = await panel(id, identity)
    const preview = action === CANCEL_PATH ? shown.actions.cancel : shown.actions.noShow
    return request(server())
      .post(`${reception(id)}/${action}`)
      .set(getAuthHeader(identity))
      .send({ expectedFeeMinor: preview.feeMinor, expectedVersion: shown.version, ...extra })
  }

  return {
    app,
    db,
    f,
    customer,
    onJih,
    server,
    reception,
    reset,
    sumOf,
    orderBalance,
    revenue,
    passBalance,
    voucherLeft,
    creditOf,
    remainingOn,
    usesOf,
    refundsOf,
    statusOf,
    leaveUses,
    checkedOut,
    passWithAddOn,
    takeAtDesk,
    panel,
    myBooking,
    cancelAsCustomer,
    staffEnd,
  }
}
