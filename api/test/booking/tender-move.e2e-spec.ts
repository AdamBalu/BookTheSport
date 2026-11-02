import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { TestUsername } from '../../prisma/seed/identities.seed'
import { MOVE_PATH, MOVE_PREVIEW_PATH } from '../../src/booking/config'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { court } from '../utils/my-bookings.utils'
import { COURT_MINOR, CUSTOMER, nextCode, RAKETA_MINOR, REASON, tenderEndFixtures } from './tender-end-fixtures'

const D = '2026-11-12'
const VALUE_PER_USE = 22_500
const NO_SPLIT = { gatewayMinor: 0, cashMinor: 0, terminalMinor: 0, voucherMinor: 0, creditMinor: 0, importedMinor: 0 }
const answered = (res: request.Response, status = 200) => {
  expect({ status: res.status, body: res.status === status ? null : res.body }).toEqual({ status, body: null })
}

/** Passes design §5, §14, plan V8: a move re-draws the pass, and a voucher's money stays money. */
describe('Tenders when a booking moves', () => {
  let app: INestApplication
  let x: Awaited<ReturnType<typeof tenderEndFixtures>>

  const mix8 = async () => x.f.passOf(await x.f.mix8(), CUSTOMER)
  const preview = async (id: string, target: object, identity: TestUsername = 'test-reception') => {
    const res = await request(app.getHttpServer())
      .post(`${x.reception(id)}/${MOVE_PREVIEW_PATH}`)
      .set(getAuthHeader(identity))
      .send(target)
    answered(res)
    return res.body
  }
  /** The preview, then the move as shown; both answers. */
  const move = async (id: string, target: object, extra: object = {}, identity: TestUsername = 'test-reception') => {
    const shown = await preview(id, target, identity)
    const { version } = await x.panel(id, identity)
    const res = await request(app.getHttpServer())
      .post(`${x.reception(id)}/${MOVE_PATH}`)
      .set(getAuthHeader(identity))
      .send({ ...target, expectedFingerprint: shown.fingerprint, expectedVersion: version, ...extra })
    return { shown, res }
  }
  const movedPayload = async (bookingId: string) => {
    const row = await x.onJih((tx) =>
      tx.notificationOutbox.findFirstOrThrow({
        where: { kind: 'booking_moved', payload: { path: ['bookingId'], equals: bookingId } },
        select: { payload: true },
      }),
    )
    return row.payload
  }
  const target = (at: string, n = 2, minutes?: number, date = D) => ({
    resourceId: court(n),
    startsAt: jihAt(date, at).toISOString(),
    ...(minutes === undefined ? {} : { minutes }),
  })

  beforeAll(async () => {
    x = await tenderEndFixtures()
    ;({ app } = x)
  })

  beforeEach(async () => {
    await x.reset()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  it('same length, new price: a new `c`, the same use, status unchanged, revenue still the use’s value', async () => {
    const passId = await mix8()
    const { id } = await x.checkedOut({ passId }, 'none')
    const { shown, res } = await move(id, target('16:00'))
    expect(shown.toTotalMinor).toBeGreaterThan(COURT_MINOR)
    expect(shown).toMatchObject({
      settledMinor: COURT_MINOR,
      outstandingAfterMinor: 0,
      refundMinor: 0,
      passAfterMove: { uses: 1 },
    })
    answered(res)
    expect(res.body.status).toBe('confirmed_paid')
    expect(res.body.passUse).toEqual({ passName: 'Mix 8', uses: 1, coveredMinor: 32_000 })
    expect(res.body.payment).toMatchObject({ settledMinor: shown.toTotalMinor, outstandingMinor: 0 })
    expect(await x.remainingOn(passId)).toBe(4)
    expect(await x.usesOf(id)).toEqual([
      { kind: 'booking', delta: -1, actorKind: 'customer' },
      { kind: 'return', delta: 1, actorKind: 'staff' },
      { kind: 'booking', delta: -1, actorKind: 'staff' },
    ])
    expect(await x.orderBalance(id)).toBe(0)
    expect(await x.revenue()).toBe(0 - VALUE_PER_USE)
  })

  it('cheaper: no money goes back, since the pass settled it, and no refund is asked for', async () => {
    const passId = await mix8()
    const { id } = await x.checkedOut({ passId }, 'none', 2, 90)
    expect(await x.remainingOn(passId)).toBe(3)
    const { shown, res } = await move(id, target('10:00', 2, 60))
    expect(shown).toMatchObject({
      toTotalMinor: COURT_MINOR,
      refundMinor: 0,
      refundSplit: NO_SPLIT,
      outstandingAfterMinor: 0,
      passAfterMove: { uses: 1 },
    })
    answered(res)
    expect(await x.remainingOn(passId)).toBe(4)
    expect(await x.refundsOf(id)).toEqual([])
    expect(await x.orderBalance(id)).toBe(0)
    expect(await x.revenue()).toBe(0 - VALUE_PER_USE)
    expect(res.body.status).toBe('confirmed_paid')
  })

  it('longer draws more', async () => {
    const passId = await mix8()
    const { id } = await x.checkedOut({ passId }, 'none')
    const { shown, res } = await move(id, target('10:00', 2, 90))
    expect(shown).toMatchObject({ passAfterMove: { uses: 2 }, outstandingAfterMinor: 0 })
    answered(res)
    expect(res.body.passUse).toEqual({ passName: 'Mix 8', uses: 2, coveredMinor: 33_000 })
    expect(await x.remainingOn(passId)).toBe(3)
    expect(await x.orderBalance(id)).toBe(0)
    expect(await x.revenue()).toBe(0 - 2 * VALUE_PER_USE)
  })

  it('too few uses: the uses come back, the play is outstanding, and it says so first', async () => {
    const passId = await mix8()
    await x.leaveUses(passId, 1)
    const { id, orderId } = await x.checkedOut({ passId }, 'none')
    expect(await x.remainingOn(passId)).toBe(0)
    const { shown, res } = await move(id, target('10:00', 2, 90))
    expect(shown).toMatchObject({ passAfterMove: null, outstandingAfterMinor: shown.toTotalMinor, refundMinor: 0 })
    answered(res)
    expect(await movedPayload(id)).toEqual({ bookingId: id, revision: 1, passUsesReturned: 1 })
    expect(res.body.status).toBe('confirmed_unpaid')
    expect(res.body.passUse).toBeNull()
    expect(res.body.payment).toMatchObject({ settledMinor: 0, outstandingMinor: shown.toTotalMinor })
    expect(await x.remainingOn(passId)).toBe(1)
    expect(await x.orderBalance(id)).toBe(shown.toTotalMinor)
    // Owed by the end of the new time, not at once: nobody became a debtor by being moved.
    const part = await x.onJih((tx) =>
      tx.orderDuePart.findFirstOrThrow({ where: { orderId, purpose: 'charge' }, select: { dueAt: true } }),
    )
    expect(part.dueAt).toEqual(new Date(jihAt(D, '11:30').getTime()))
  })

  it('off its validity: reopens, confirmed_unpaid, and a later move finds no pass by itself', async () => {
    const passId = await x.f.passOf(await x.f.mix8(), CUSTOMER, { validUntil: new Date(D) })
    const { id } = await x.checkedOut({ passId }, 'none')
    const away = await move(id, target('10:00', 2, undefined, '2026-11-19'))
    expect(away.shown.passAfterMove).toBeNull()
    answered(away.res)
    expect(away.res.body.status).toBe('confirmed_unpaid')
    expect(await x.remainingOn(passId)).toBe(5)
    expect(await x.revenue()).toBeLessThan(0)
    // A move no longer standing on a pass does not find one by itself: reception applies it again.
    const back = await move(id, target('10:00'))
    expect(back.shown.passAfterMove).toBeNull()
    answered(back.res)
    expect(await x.remainingOn(passId)).toBe(5)
  })

  it('valid on the last local date, off on the next: by the date of play, not the instant', async () => {
    const passId = await x.f.passOf(await x.f.mix8(), CUSTOMER, { validUntil: new Date('2026-11-13') })
    const { id } = await x.checkedOut({ passId }, 'none')
    expect((await preview(id, target('20:00', 2, 60, '2026-11-13'))).passAfterMove).toEqual({ uses: 1 })
    expect((await preview(id, target('10:00', 2, 60, '2026-11-14'))).passAfterMove).toBeNull()
  })

  it('a pass and a paid add-on, moved longer: the money stays, the pass takes the new play', async () => {
    const passId = await mix8()
    const { id } = await x.passWithAddOn(passId)
    await x.takeAtDesk(id, 'card_terminal', RAKETA_MINOR)
    const { shown, res } = await move(id, target('10:00', 2, 90))
    expect(shown).toMatchObject({ refundMinor: 0, outstandingAfterMinor: 0, passAfterMove: { uses: 2 } })
    answered(res)
    expect(res.body.status).toBe('confirmed_paid')
    expect(await x.refundsOf(id)).toEqual([])
    expect(await x.orderBalance(id)).toBe(0)
  })

  it('a voucher’s money stays money: cheaper goes back on it, with the Refund permission', async () => {
    const code = nextCode()
    const voucherId = await x.f.voucherOf(await x.f.voucher(), CUSTOMER, code)
    const { id } = await x.checkedOut({ voucherCode: code }, 'none', 2, 90)
    const paid = 100_000 - (await x.voucherLeft(voucherId))
    const { shown, res } = await move(id, target('10:00', 2, 60), { refund: REASON }, 'test-reception-refund')
    expect(shown).toMatchObject({
      passAfterMove: null,
      refundMinor: paid - COURT_MINOR,
      refundSplit: { ...NO_SPLIT, voucherMinor: paid - COURT_MINOR },
    })
    answered(res)
    expect(await x.voucherLeft(voucherId)).toBe(100_000 - COURT_MINOR)
    expect(await x.orderBalance(id)).toBe(0)
    expect(res.body.status).toBe('confirmed_paid')
  })

  it('a voucher’s delta is settled like any other: dearer reopens for the difference', async () => {
    const code = nextCode()
    await x.f.voucherOf(await x.f.voucher(), CUSTOMER, code)
    const { id } = await x.checkedOut({ voucherCode: code }, 'none')
    const { shown, res } = await move(id, target('10:00', 2, 90))
    expect(shown.outstandingAfterMinor).toBe(shown.toTotalMinor - COURT_MINOR)
    answered(res)
    expect(res.body.status).toBe('confirmed_unpaid')
    expect(await x.orderBalance(id)).toBe(shown.toTotalMinor - COURT_MINOR)
  })

  it('the moved mail names the uses only when they came back', async () => {
    const passId = await mix8()
    const { id } = await x.checkedOut({ passId }, 'none', 2)
    answered((await move(id, target('16:00'))).res)
    expect(await movedPayload(id)).toEqual({ bookingId: id, revision: 1 })
  })
})
