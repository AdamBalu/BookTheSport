import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PAYMENT_REFUNDS_PATH, PAYMENTS_PATH } from '../../src/payments/config'
import { ModuleLiveReader } from '../../src/platform/centres/module-live.reader'
import { postLedger } from '../../src/sales/ledger/posting'
import { CentreModuleEnum } from '../../src/tenancy/centre-modules'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, setCentreModules } from '../utils/centre.utils'
import { JIH, RefundFixture, RefundFixtures, refundFixtures } from './refund-fixtures'

const ORIGINAL = { target: 'original_method', reason: 'customer_request' }
const TO_CREDIT = { target: 'credit', reason: 'closure' }
const JANA = PEOPLE_IDS.jihCustomer
const PRICE = 30_000

/**
 * Centre modules design §5, on the real routes: what holds Kredit on while a credit-paid court can still be cancelled, and
 * where that refund goes when Kredit went off regardless, in the window §5 accepts.
 */
describe('Credit money coming back with Kredit off', () => {
  let f: RefundFixtures

  const liveCredit = () => f.app.get(ModuleLiveReader).moduleLiveOf(JIH, CentreModuleEnum.CREDIT)
  const kredit = (moduleCredit: boolean) => setCentreModules(f.app, f.db, JIH, { moduleCredit })
  const setPolicyTarget = (refundTarget: 'credit' | 'original_method') =>
    f.onJih((tx) =>
      tx.cancellationPolicy.updateMany({ where: { centreId: JIH, archivedAt: null }, data: { refundTarget } }),
    )
  const plantCredit = (amountMinor: number) =>
    f.onJih((tx) =>
      postLedger(tx, {
        kind: 'opening_balance',
        actor: { kind: 'import', staffId: null },
        occurredAt: new Date(),
        entries: [
          { account: { kind: 'system', system: 'migration_equity' }, amountMinor },
          { account: { kind: 'customer_credit', profileId: JANA }, amountMinor: 0 - amountMinor },
        ],
      }),
    )
  /** A court of Jana's next week, paid whole from her credit: the balance is 0 again. */
  const paidByCredit = async (): Promise<RefundFixture & { paymentId: string }> => {
    await plantCredit(PRICE)
    const fixture = await f.booking(PRICE, JANA)
    const paymentId = await f.pay(fixture, 'credit', PRICE)
    expect(await f.creditOf(JANA)).toBe(0)
    return { ...fixture, paymentId }
  }
  const customerCancel = (bookingId: string) =>
    request(f.app.getHttpServer())
      .post(centreUrl('jih', `/me/bookings/${bookingId}/cancel`))
      .set(getAuthHeader('test-customer'))
      .send({ expectedFeeMinor: 0 })
  const walletEntries = () =>
    request(f.app.getHttpServer()).get(centreUrl('jih', '/me/wallet/entries')).set(getAuthHeader('test-customer'))

  /** Whatever a test left on Jana's balance goes back out, so the next one reads only its own. */
  const emptyCredit = async () => {
    const held = await f.creditOf(JANA)
    if (held > 0) await plantCredit(0 - held)
  }

  beforeAll(async () => {
    f = await refundFixtures()
  })

  beforeEach(async () => {
    await setPolicyTarget('original_method')
    await kredit(true)
  })

  afterEach(emptyCredit)

  afterAll(async () => {
    await f.app.close()
  })

  it('a court paid from credit holds Kredit on though the balance is 0 and the policy moved on', async () => {
    const { bookingId } = await paidByCredit()
    expect(await liveCredit()).toEqual([{ kind: 'refund_to_credit', count: null }])

    await customerCancel(bookingId).expect(200)

    expect(await f.creditOf(JANA)).toBe(PRICE)
    expect(await liveCredit()).toEqual([{ kind: 'credit_balances', count: 1 }])
  })

  describe('Kredit off through the window', () => {
    it("a customer's cancellation lands on the credit account, unreachable, and the console reports it", async () => {
      const { bookingId } = await paidByCredit()
      await kredit(false)

      await customerCancel(bookingId).expect(200)

      expect(await f.creditOf(JANA)).toBe(PRICE)
      expect((await f.refundsOf({ bookingId })).map((row) => [row.target, row.status])).toEqual([
        ['credit', 'accepted'],
      ])
      const off = await walletEntries().expect(404)
      expect(off.body.code).toBe('MODULE_OFF')
      expect(await liveCredit()).toEqual([{ kind: 'credit_balances', count: 1 }])

      await kredit(true)
      await walletEntries().expect(200)
    })

    it('a desk cancellation the way the money came ends in the same place; to credit by choice is refused', async () => {
      const fixture = await paidByCredit()
      await kredit(false)

      const refused = await f.act(fixture, 'cancel', { refund: TO_CREDIT, expectedFeeMinor: 0 })
      expect({ status: refused.status, code: refused.body.code }).toEqual({ status: 404, code: 'MODULE_OFF' })
      expect(await f.creditOf(JANA)).toBe(0)

      const res = await f.act(fixture, 'cancel', { refund: ORIGINAL, expectedFeeMinor: 0 })
      expect(res.status).toBe(200)
      expect(await f.creditOf(JANA)).toBe(PRICE)
      expect(await liveCredit()).toEqual([{ kind: 'credit_balances', count: 1 }])
    })

    it('a manual refund of credit money, which needs no booking still to come, too', async () => {
      const { paymentId } = await paidByCredit()
      await kredit(false)

      await request(f.app.getHttpServer())
        .post(centreUrl('jih', `/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`))
        .set(getAuthHeader('test-reception-refund'))
        .send({ clientRequestId: randomUUID(), amountMinor: PRICE, ...ORIGINAL })
        .expect(201)

      expect(await f.creditOf(JANA)).toBe(PRICE)
      expect(await liveCredit()).toEqual([{ kind: 'credit_balances', count: 1 }])
    })
  })
})
