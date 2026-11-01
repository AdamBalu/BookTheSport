import request from 'supertest'

import { MY_PAYMENTS_PATH } from '../../src/payments/config'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { RefundFixtures, refundFixtures } from './refund-fixtures'

const MINE = centreUrl('jih', `/${MY_PAYMENTS_PATH}`)
/** Past everything else the suite pays, so these rows open the list. */
const on = (monthDay: string) => new Date(`2099-${monthDay}T12:00:00.000Z`)

/** "Moje platby" shows `paidAt`, or `createdAt` before the money came: the list reads in that order (payments design §4). */
describe('GET /me/payments: the order', () => {
  let f: RefundFixtures

  beforeAll(async () => {
    f = await refundFixtures()
  })

  afterAll(async () => {
    await f.app.close()
  })

  const planted = async (dates: { createdAt: Date; paidAt: Date | null }): Promise<string> => {
    const paymentId = await f.pay(await f.booking(10000), 'card_terminal', 10000)
    await f.onJih((tx) =>
      tx.payment.update({
        where: { id: paymentId },
        data: { ...dates, ...(dates.paidAt === null ? { status: 'pending' } : {}) },
      }),
    )
    return paymentId
  }
  const page = async (pageNumber: number, pageSize: number) => {
    const res = await request(f.app.getHttpServer())
      .get(MINE)
      .query({ pageNumber, pageSize })
      .set(getAuthHeader('test-customer'))
      .expect(200)
    return res.body as { data: { id: string }[]; total: number; pageCount: number }
  }

  it('sorts by the date shown, paid first by when it was paid, and pages without repeating or losing a row', async () => {
    const paidLast = await planted({ createdAt: on('01-01'), paidAt: on('03-01') })
    const notPaid = await planted({ createdAt: on('02-15'), paidAt: null })
    const paidEarly = await planted({ createdAt: on('02-20'), paidAt: on('01-15') })
    // The same moment twice: the id decides, so a page boundary between them is stable.
    const tied = [
      await planted({ createdAt: on('01-02'), paidAt: on('01-10') }),
      await planted({ createdAt: on('01-03'), paidAt: on('01-10') }),
    ].sort()
    const expected = [paidLast, notPaid, paidEarly, tied[1], tied[0]]

    expect((await page(0, 5)).data.map((row) => row.id)).toEqual(expected)
    const paged = [...(await page(0, 2)).data, ...(await page(1, 2)).data, ...(await page(2, 2)).data]
    expect(paged.map((row) => row.id)).toEqual(expected)
    const { total, pageCount } = await page(0, 5)
    expect({ total, pageCount }).toEqual({ total: 5, pageCount: 1 })
  })

  it('401 without a token', async () => {
    await request(f.app.getHttpServer()).get(MINE).expect(401)
  })
})
