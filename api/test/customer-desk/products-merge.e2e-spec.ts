import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { CUSTOMER_PARAM, MERGE_PATH, MERGE_PREVIEW_PATH } from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { HOLDINGS_PATH, ME_PATH } from '../../src/products/config'
import { HoldingsDto } from '../../src/products/holdings/holdings.dto'
import { tenderFixtures } from '../products/tender-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { bookingSpecApp, JIH } from '../utils/my-bookings.utils'

const route = (path: string, id: string) =>
  centreUrl('jih', `/${CUSTOMERS_TAG}/${path.replace(`:${CUSTOMER_PARAM}`, id)}`)
const SURVIVOR = PEOPLE_IDS.jihWatch

/** Passes design §9.3 (plan V11): a merge moves holdings; the preview says what it moves; a survivor can use them. */
describe('ProductsProfileMerge', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof tenderFixtures>

  const staff = () => getAuthHeader('test-reception')
  const desk = () =>
    f.onJih(async (tx) => {
      const { id } = await tx.customerProfile.create({
        data: { centreId: JIH, language: 'cs', phoneE164: `+42073${String(Math.random()).slice(2, 9)}` },
        select: { id: true },
      })
      await tx.person.create({ data: { centreId: JIH, customerProfileId: id, firstName: 'Tomas', lastName: 'Cerny' } })
      return id
    })

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = tenderFixtures(app, db)
    await f.completeCompany()
  })

  afterAll(async () => {
    await app.close()
  })

  it('previews what it moves, moves it, and the survivor holds the pass', async () => {
    const duplicate = await desk()
    const passId = await f.passOf(await f.mix8({ name: 'Mix po sloučení' }), duplicate)
    const voucherId = await f.voucherOf(await f.voucher(), duplicate, '7KQ4M2XP9T3HW8RD')
    const membership = await f.sell(await f.membership(), duplicate)
    const redemption = await f.onJih(async (tx) => {
      const rule = await tx.discountRule.create({ data: { centreId: JIH, kind: 'percent', value: 1000 } })
      const code = await tx.discountCode.create({
        data: { centreId: JIH, discountRuleId: rule.id, code: 'SLOUCENI-KOD' },
      })
      return tx.discountCodeRedemption.create({
        data: { centreId: JIH, discountCodeId: code.id, orderId: membership.orderId, customerProfileId: duplicate },
      })
    })

    const shown = await request(app.getHttpServer())
      .get(route(MERGE_PREVIEW_PATH, SURVIVOR))
      .query({ duplicateId: duplicate })
      .set(staff())
      .expect(200)
    const { moves } = shown.body as { moves: Record<string, number> }
    expect(moves).toEqual(
      expect.objectContaining({ passes: 1, productMemberships: 1, vouchers: 1, codeRedemptions: 1 }),
    )

    const done = await request(app.getHttpServer())
      .post(route(MERGE_PATH, SURVIVOR))
      .set(staff())
      .send({ duplicateId: duplicate })
      .expect(200)
    expect((done.body as { moved: Record<string, number> }).moved).toEqual(moves)

    const rows = await f.onJih(async (tx) => ({
      pass: await tx.pass.findUniqueOrThrow({ where: { id: passId }, select: { holderProfileId: true } }),
      voucher: await tx.giftVoucher.findUniqueOrThrow({
        where: { id: voucherId },
        select: { purchaserProfileId: true },
      }),
      membership: await tx.membership.findFirstOrThrow({
        where: { orderLineId: membership.lineId },
        select: { customerProfileId: true, id: true },
      }),
      groupRow: await tx.customerGroupMembership.findFirstOrThrow({
        where: { membership: { orderLineId: membership.lineId } },
        select: { customerProfileId: true, membershipId: true },
      }),
      redemption: await tx.discountCodeRedemption.findUniqueOrThrow({
        where: { id: redemption.id },
        select: { customerProfileId: true },
      }),
    }))
    expect(rows).toEqual({
      pass: { holderProfileId: SURVIVOR },
      voucher: { purchaserProfileId: SURVIVOR },
      membership: { customerProfileId: SURVIVOR, id: expect.any(String) },
      groupRow: { customerProfileId: SURVIVOR, membershipId: rows.membership.id },
      redemption: { customerProfileId: SURVIVOR },
    })

    const holdings = await request(app.getHttpServer())
      .get(centreUrl('jih', `/${ME_PATH}/${HOLDINGS_PATH}`))
      .set(getAuthHeader('test-customer-watch'))
      .expect(200)
    const pass = (holdings.body as HoldingsDto).passes.find((row) => row.id === passId)
    expect(pass).toEqual(expect.objectContaining({ name: 'Mix po sloučení', state: 'usable' }))
  })

  it('moves nothing of the survivor, and an empty duplicate reports zero of each', async () => {
    const duplicate = await desk()
    const res = await request(app.getHttpServer())
      .get(route(MERGE_PREVIEW_PATH, SURVIVOR))
      .query({ duplicateId: duplicate })
      .set(staff())
      .expect(200)
    expect((res.body as { moves: Record<string, number> }).moves).toEqual(
      expect.objectContaining({ passes: 0, productMemberships: 0, vouchers: 0, codeRedemptions: 0 }),
    )
  })
})
