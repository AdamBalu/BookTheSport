import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { Tender } from '../../generated/prisma'
import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { CUSTOMER_CREDIT_PATH, RECEPTION_PAYMENTS_PATH } from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { creditBalance } from '../../src/sales/ledger/balances'
import { postLedger } from '../../src/sales/ledger/posting'
import { readPgSmokeRun } from '../pg-db'
import { lineOf, OrderFixtures, orderFixtures } from '../sales/order-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const PAYMENTS = centreUrl('jih', `/${RECEPTION_PAYMENTS_PATH}`)
const topUpsUrl = (customerId: string) =>
  centreUrl('jih', `/reception/${CUSTOMER_CREDIT_PATH.replace(':customerId', `customers/${customerId}`)}/top-ups`)

/**
 * Credit design §7, Review Focus 8, on real PostgreSQL: the credit lock serialises takers, so the second gets a clean 409
 * and never a refused COMMIT. PGlite has one connection and swallows a failed COMMIT, so neither could show here.
 */
describe('Desk credit concurrency on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let fixtures: OrderFixtures
  let app: INestApplication
  let db: ExtendedPrismaClient
  let hour = 0

  beforeAll(async () => {
    fixtures = await orderFixtures()
    ;({ app, db } = fixtures)
    await seedDefaultNumberSeries(db)
    await inCentre(db, JIH, async (tx) => {
      const fields = {
        legalName: 'Sportcentrum s.r.o.',
        ico: '87654321',
        addressLines: ['Hlavní 1'],
        country: 'CZ' as const,
      }
      await tx.centreCompany.upsert({ where: { centreId: JIH }, create: { centreId: JIH, ...fields }, update: fields })
      await tx.centreSettings.update({
        where: { centreId: JIH },
        data: { creditTopUpPresetsMinor: [100_000] },
      })
    })
  })

  afterAll(async () => {
    await app.close()
  })

  const withCredit = (amountMinor: number) =>
    inCentre(db, JIH, async (tx) => {
      const { id } = await tx.customerProfile.create({ data: { centreId: JIH, language: 'cs' } })
      await postLedger(tx, {
        kind: 'opening_balance',
        actor: { kind: 'import', staffId: null },
        occurredAt: new Date(),
        entries: [
          { account: { kind: 'system', system: 'migration_equity' }, amountMinor },
          { account: { kind: 'customer_credit', profileId: id }, amountMinor: 0 - amountMinor },
        ],
      })
      return id
    })

  const bookingOf = async (profileId: string, totalMinor: number) => {
    hour += 1
    const { orderId, bookingId } = await fixtures.confirmedBooking(20, hour, (id) => [
      lineOf(id, 'court_time', totalMinor),
    ])
    return inCentre(db, JIH, async (tx) => {
      await tx.order.update({ where: { id: orderId }, data: { customerProfileId: profileId } })
      await tx.booking.update({ where: { id: bookingId }, data: { bookerProfileId: profileId } })
      const part = await tx.orderDuePart.findFirstOrThrow({ where: { orderId } })
      return { bookingId, duePartId: part.id }
    })
  }

  const spend = (share: { bookingId: string; duePartId: string }, amountMinor: number) =>
    request(app.getHttpServer())
      .post(PAYMENTS)
      .set(getAuthHeader('test-reception'))
      .send({
        clientRequestId: randomUUID(),
        items: [{ ...share, amountMinor }],
        tenders: [{ tender: Tender.credit, amountMinor }],
      })
  const topUp = (customerId: string, clientRequestId: string) =>
    request(app.getHttpServer())
      .post(topUpsUrl(customerId))
      .set(getAuthHeader('test-reception'))
      .send({ clientRequestId, amountMinor: 100_000, tender: Tender.cash })

  const balanceOf = (profileId: string) => inCentre(db, JIH, (tx) => creditBalance(tx, profileId))

  it('two parallel spends of one balance: one 201, one 409 with the figure, never a 500', async () => {
    for (let round = 0; round < 5; round += 1) {
      const profileId = await withCredit(30_000)
      const [first, second] = await Promise.all([bookingOf(profileId, 30_000), bookingOf(profileId, 30_000)])
      const answers = await Promise.all([spend(first, 30_000), spend(second, 30_000)])
      expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409])
      const refused = answers.find((answer) => answer.status === 409)
      expect(refused?.body).toMatchObject({ code: 'CREDIT_INSUFFICIENT', details: ['0'] })
      expect(await balanceOf(profileId)).toBe(0)
    }
  })

  it('a payout beside a spend of the same balance: one 201, one 409 with the figure, never a 500', async () => {
    await inCentre(db, JIH, (tx) =>
      tx.centreSettings.update({ where: { centreId: JIH }, data: { creditPayoutAllowed: true } }),
    )
    for (let round = 0; round < 5; round += 1) {
      const profileId = await withCredit(30_000)
      const share = await bookingOf(profileId, 30_000)
      const payout = request(app.getHttpServer())
        .post(topUpsUrl(profileId).replace('/top-ups', '/payouts'))
        .set(getAuthHeader('test-reception-refund'))
        .send({ clientRequestId: randomUUID(), expectedMinor: 30_000, tender: Tender.cash })
      const answers = await Promise.all([payout, spend(share, 30_000)])
      expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409])
      expect(answers.find((answer) => answer.status === 409)?.body).toMatchObject({ details: ['0'] })
      expect(await balanceOf(profileId)).toBe(0)
    }
  })

  it('two parallel spends that fit both pass, whichever goes first', async () => {
    const profileId = await withCredit(60_000)
    const [first, second] = await Promise.all([bookingOf(profileId, 30_000), bookingOf(profileId, 30_000)])
    const answers = await Promise.all([spend(first, 30_000), spend(second, 30_000)])
    expect(answers.map((answer) => answer.status)).toEqual([201, 201])
    expect(await balanceOf(profileId)).toBe(0)
  })

  it('a double tap on a top-up credits once and answers the same ids', async () => {
    const profileId = await withCredit(100)
    const id = randomUUID()
    const answers = await Promise.all([topUp(profileId, id), topUp(profileId, id)])
    expect(answers.map((answer) => answer.status)).toEqual([201, 201])
    expect(answers[0].body.payment.id).toBe(answers[1].body.payment.id)
    expect(await balanceOf(profileId)).toBe(100_100)
  })

  it('a top-up meeting a spend gives neither a conflict nor a 500', async () => {
    const profileId = await withCredit(30_000)
    const share = await bookingOf(profileId, 30_000)
    const answers = await Promise.all([spend(share, 30_000), topUp(profileId, randomUUID())])
    expect(answers.map((answer) => answer.status)).toEqual([201, 201])
    expect(await balanceOf(profileId)).toBe(100_000)
  })
})
