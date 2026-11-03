import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { addDays, fromLocalDate } from '../../src/catalogue/availability/local-time'
import { ME_TAG } from '../../src/customer/config'
import { ANONYMISE_PATH, ERASURE_PREVIEW_PATH, ME_DATA_EXPORT_PATH } from '../../src/customer-data/config'
import { ProfileErasureService } from '../../src/customer-data/erasure/profile-erasure.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CHECK_PATH, CODES_PATH } from '../../src/products/config'
import { generateVoucherCode } from '../../src/products/vouchers/voucher-code'
import { customerUrl } from '../customer-desk/desk-fixtures'
import { tenderFixtures } from '../products/tender-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { bookingSpecApp } from '../utils/my-bookings.utils'
import { testVoucherCodeHash } from '../utils/voucher.utils'
import { inTenant, JIH } from './erasure-fixtures'

const NOW = new Date()
const TODAY = NOW.toISOString().slice(0, 10)
const CUSTOMER = PEOPLE_IDS.jihCustomer
const ME_EXPORT = centreUrl('jih', `/${ME_TAG}/${ME_DATA_EXPORT_PATH}`)

type Mode = Parameters<ProfileErasureService['erase']>[2]

/**
 * Passes design §9.1, §9.2 (plan V11): what an erasure does to each table of a person's products, the `pass` blocker in
 * each mode, and the customer's copy. `erasure-canary` and `export-canary` scan the same rows generically.
 */
describe('Products in erasure and copy', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof tenderFixtures>

  const api = () => request(app.getHttpServer())
  const admin = () => getAuthHeader('test-centre-admin')
  const freshProfile = () =>
    f.onJih(async (tx) => {
      const { id } = await tx.customerProfile.create({
        data: { centreId: JIH, language: 'cs', phoneE164: `+42073${String(Math.random()).slice(2, 9)}` },
        select: { id: true },
      })
      await tx.person.create({ data: { centreId: JIH, customerProfileId: id, firstName: 'Karel', lastName: 'Starý' } })
      return id
    })
  const eraseAs = (profileId: string, mode: Mode) =>
    inTenant(app, JIH, (tx) => app.get(ProfileErasureService, { strict: false }).erase(tx, profileId, mode, new Date()))
  const preview = (profileId: string) => api().get(customerUrl(ERASURE_PREVIEW_PATH, profileId)).set(admin())
  const anonymise = (profileId: string, body: object) =>
    api().post(customerUrl(ANONYMISE_PATH, profileId)).set(admin()).send(body)
  const anonymisedAtOf = (id: string) =>
    f.onJih(async (tx) => (await tx.customerProfile.findUniqueOrThrow({ where: { id } })).anonymisedAt)
  const refusalOf = async (attempt: Promise<unknown>) =>
    attempt.then(
      () => null,
      (err: unknown) => (err as { details?: unknown }).details,
    )

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = tenderFixtures(app, db)
    await f.completeCompany()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the pass blocker (§9.2)', () => {
    it('counts what a usable pass holds, refuses the customer and the admin until accepted', async () => {
      const profileId = await freshProfile()
      await f.passOf(await f.mix8(), profileId)

      const shown = await preview(profileId).expect(200)
      expect(shown.body).toEqual({
        upcomingBookings: 0,
        debtMinor: 0,
        creditMinor: 0,
        passMinor: 180_000,
        currency: 'CZK',
        payoutAllowed: false,
        blockers: ['pass'],
        mergedProfiles: 0,
        hasLogin: false,
      })
      const centre = await f.onJih((tx) => tx.centre.findUniqueOrThrow({ where: { id: JIH } }))
      expect(await refusalOf(eraseAs(profileId, { kind: 'customer' }))).toEqual([centre.name, 'pass'])
      const refused = await anonymise(profileId, { acceptDebt: false }).expect(409)
      expect(refused.body).toEqual({
        statusCode: 409,
        code: 'ERASURE_BLOCKED',
        message: 'This customer cannot be erased yet.',
        details: [centre.name, 'pass'],
      })
      await anonymise(profileId, { acceptDebt: false, acceptCredit: true }).expect(409)
      expect(await anonymisedAtOf(profileId)).toBeNull()

      await anonymise(profileId, { acceptDebt: false, acceptPass: true }).expect(200)
      expect(await anonymisedAtOf(profileId)).not.toBeNull()
    })

    it('400 for acceptPass that is not a boolean', async () => {
      const res = await anonymise(await freshProfile(), { acceptDebt: false, acceptPass: 'yes' }).expect(400)
      expect((res.body as { details: unknown }).details).toEqual(['acceptPass must be a boolean value'])
    })

    it('counts a merged duplicate’s pass; an expired or a voided pass does not block', async () => {
      const merged = await freshProfile()
      const duplicate = await freshProfile()
      await f.onJih((tx) =>
        tx.customerProfile.update({ where: { id: duplicate }, data: { mergedIntoId: merged, mergedAt: NOW } }),
      )
      await f.passOf(await f.mix8(), duplicate)
      expect((await preview(merged).expect(200)).body).toEqual(expect.objectContaining({ passMinor: 180_000 }))

      const expired = await freshProfile()
      await f.passOf(await f.mix8(), expired, {
        validFrom: fromLocalDate(addDays(TODAY, -100)),
        validUntil: fromLocalDate(addDays(TODAY, -2)),
      })
      const voided = await freshProfile()
      await f.passOf(await f.mix8(), voided, { voidedAt: NOW })
      const lastDay = await freshProfile()
      await f.passOf(await f.mix8(), lastDay, { validUntil: fromLocalDate(addDays(TODAY, 1)) })
      expect((await preview(lastDay).expect(200)).body).toEqual(expect.objectContaining({ blockers: ['pass'] }))
      for (const id of [expired, voided]) {
        expect((await preview(id).expect(200)).body).toEqual(expect.objectContaining({ passMinor: 0, blockers: [] }))
      }
    })

    it('a membership and its free time hold no value and do not block', async () => {
      const profileId = await freshProfile()
      await f.sell(
        await f.membership({
          freeTimeActivityId: CATALOGUE_IDS.activities.squash,
          freeMinutesPerPeriod: 120,
        }),
        profileId,
      )
      const held = await f.onJih((tx) => tx.pass.count({ where: { holderProfileId: profileId } }))
      const { blockers, passMinor } = (await preview(profileId).expect(200)).body as {
        blockers: string[]
        passMinor: number
      }
      expect({ held, passMinor, pass: blockers.includes('pass') }).toEqual({ held: 1, passMinor: 0, pass: false })
    })

    it('the nightly job proceeds with value on the pass', async () => {
      const profileId = await freshProfile()
      await f.passOf(await f.mix8(), profileId)
      await eraseAs(profileId, { kind: 'inactivity' })
      expect(await anonymisedAtOf(profileId)).not.toBeNull()
    })
  })

  describe('what an erasure leaves (§9.1)', () => {
    it('keeps the pass on the anonymised profile; a voucher loses its buyer and still reads as a voucher', async () => {
      const profileId = await freshProfile()
      const passId = await f.passOf(await f.mix8(), profileId)
      const code = generateVoucherCode()
      const voucherId = await f.voucherOf(await f.voucher(), profileId, code)
      const redeemer = await f.onJih((tx) =>
        tx.codeAttempt.create({ data: { centreId: JIH, customerProfileId: profileId, ipHash: randomUUID() } }),
      )

      await anonymise(profileId, { acceptDebt: false, acceptPass: true }).expect(200)

      const after = await f.onJih(async (tx) => ({
        pass: await tx.pass.findUniqueOrThrow({ where: { id: passId }, select: { holderProfileId: true } }),
        voucher: await tx.giftVoucher.findUniqueOrThrow({
          where: { id: voucherId },
          select: { purchaserProfileId: true, codeHash: true, voidedAt: true },
        }),
        attempt: await tx.codeAttempt.count({ where: { id: redeemer.id } }),
      }))
      expect(after).toEqual({
        pass: { holderProfileId: profileId },
        voucher: { purchaserProfileId: null, codeHash: testVoucherCodeHash(code), voidedAt: null },
        attempt: 0,
      })

      const online = await api()
        .post(centreUrl('jih', `/${CODES_PATH}/${CHECK_PATH}`))
        .set(getAuthHeader('test-customer'))
        .send({ code, activityId: CATALOGUE_IDS.activities.squash })
      expect(online.body).toEqual(expect.objectContaining({ kind: 'voucher', reason: null }))
      const desk = await api()
        .post(centreUrl('jih', `/reception/${CODES_PATH}/${CHECK_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({ code })
      expect(desk.body).toEqual(
        expect.objectContaining({ kind: 'voucher', last4: code.slice(-4), remainingMinor: 100_000 }),
      )
    })
  })

  describe('the copy (§9.2)', () => {
    it('has the holdings, with what a voucher holds, and neither its code nor its hash', async () => {
      const code = generateVoucherCode()
      const product = await f.mix8({ name: 'Mix 8 kanár' })
      const passId = await f.passOf(product, CUSTOMER)
      const voucherId = await f.voucherOf(await f.voucher(), CUSTOMER, code)
      const res = await api().post(ME_EXPORT).set(getAuthHeader('test-customer')).expect(200)
      const file = JSON.parse(res.text) as Record<string, Record<string, unknown>[]>

      expect(file.passes?.find((pass) => pass.id === passId)).toEqual(
        expect.objectContaining({
          name: 'Mix 8 kanár',
          holderProfileId: CUSTOMER,
          validFrom: expect.any(String),
          allowances: expect.arrayContaining([
            expect.objectContaining({ activityName: 'Squash', usesGranted: 5, uses: [] }),
          ]),
        }),
      )
      expect(file.vouchers?.find((voucher) => voucher.id === voucherId)).toEqual({
        id: voucherId,
        name: 'Poukaz 1 000 Kč',
        last4: code.slice(-4),
        faceValueMinor: 100_000,
        remainingMinor: 100_000,
        validUntil: null,
        createdAt: expect.any(String),
      })
      expect(file.memberships).toEqual(expect.any(Array))
      expect(file.discountCodesUsed).toEqual(expect.any(Array))
      expect(res.text).not.toContain(code)
      expect(res.text).not.toContain(testVoucherCodeHash(code))
    })
  })
})
