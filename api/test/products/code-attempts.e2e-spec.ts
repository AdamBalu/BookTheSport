import { INestApplication } from '@nestjs/common'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CHECK_PATH, CODES_PATH } from '../../src/products/config'
import { voucherCodeHash } from '../../src/products/vouchers/voucher-code'
import { LedgerService } from '../../src/sales/ledger/ledger.service'
import { saleEntries } from '../../src/sales/ledger/product-postings'
import { OrdersService } from '../../src/sales/orders/orders.service'
import { getAuthHeader } from '../utils/auth.utils'
import { asApp, centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, freeTheCourts, JIH } from '../utils/my-bookings.utils'
import { expectStaffProtected } from '../utils/security.utils'
import { checkoutOf, createCode, jih, NOW, WRONG_CODE } from './code-fixtures'

const CHECK = jih(`/${CODES_PATH}/${CHECK_PATH}`)
const DESK_CHECK = jih(`/reception/${CODES_PATH}/${CHECK_PATH}`)
const SQUASH = CATALOGUE_IDS.activities.squash
const MINUTE_MS = 60_000
/** Fields whose name ends in `Code` and that hold nothing a guess could use: a postal code. */
const NOT_A_CODE = ['addressPostalCode']
const BLOCKED = {
  statusCode: 429,
  code: 'CODE_ATTEMPTS_BLOCKED',
  message: 'Too many attempts; try again later.',
}
const NOT_VALID = { statusCode: 409, code: 'CODE_NOT_VALID', message: 'This code is not valid.' }
const NOTHING = { last4: null, remainingMinor: null, validUntil: null }

/** Passes design §2.6, §14, plan V3, Review Focus 1 and 2: guessing is counted, on every route, past the rollback. */
describe('Code attempts', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let checkout: ReturnType<typeof checkoutOf>

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const attempts = () => onJih((tx) => tx.codeAttempt.count({ where: { centreId: JIH } }))
  const check = (code: string, identity: 'test-customer' | 'test-customer-watch' = 'test-customer') =>
    request(app.getHttpServer()).post(CHECK).set(getAuthHeader(identity)).send({ code, activityId: SQUASH })
  const deskCheck = (code: string) =>
    request(app.getHttpServer()).post(DESK_CHECK).set(getAuthHeader('test-reception')).send({ code })
  const at = (instant: number) => {
    jest.useRealTimers()
    freezeDate(new Date(instant).toISOString())
  }

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    checkout = checkoutOf(app)
  })

  beforeEach(async () => {
    freezeDate(NOW)
    await onJih(async (tx) => {
      await freeTheCourts(tx)
      await tx.codeAttempt.deleteMany({ where: { centreId: JIH } })
    })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('security', () => {
    it('the desk’s check is reception’s', async () => {
      await expectStaffProtected(app, 'post', DESK_CHECK, { minRole: StaffRoleEnum.RECEPTION })
      await request(app.getHttpServer())
        .post(centreUrl('sever', `/reception/${CODES_PATH}/${CHECK_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({ code: WRONG_CODE })
        .expect(404)
    })

    it('every field that can hold a code is on a route that goes through the gate', () => {
      const document = SwaggerModule.createDocument(app, new DocumentBuilder().build())
      const routes: string[] = []
      const schemaOf = (ref: string | undefined) =>
        ref === undefined
          ? null
          : (document.components?.schemas?.[ref.split('/').pop() ?? ''] as {
              properties?: Record<string, { $ref?: string; items?: { $ref?: string } }>
            })
      /** Its own fields and those of the objects it nests: a voucher's code sits in `tenders[]`. */
      const fieldsOf = (ref: string | undefined): string[] =>
        Object.entries(schemaOf(ref)?.properties ?? {}).flatMap(([field, property]) => [
          field,
          ...fieldsOf(property.$ref ?? property.items?.$ref),
        ])
      for (const [path, item] of Object.entries(document.paths))
        for (const [method, operation] of Object.entries(item)) {
          const body = (operation as { requestBody?: { content?: Record<string, { schema?: { $ref?: string } }> } })
            .requestBody
          if (
            fieldsOf(body?.content?.['application/json']?.schema?.$ref).some(
              (field) => !NOT_A_CODE.includes(field) && (field === 'code' || field.endsWith('Code')),
            )
          )
            routes.push(`${method.toUpperCase()} ${path}`)
        }
      // A new route with a code joins this list only once its code goes through `CodeGate` and it is `@CodeRoute()`.
      expect(routes.sort()).toEqual([
        'POST /booking/price',
        'POST /bookings/orders/{orderId}/confirm',
        'POST /bookings/orders/{orderId}/pay',
        'POST /codes/check',
        'POST /reception/codes/check',
        'POST /reception/payments',
      ])
    })
  })

  describe('the answer', () => {
    it('reads the same for wrong and unknown, on the check and on the routes that refuse', async () => {
      const res = await check(WRONG_CODE).expect(200)
      expect(res.body).toEqual({ kind: null, reason: 'not_valid', ...NOTHING })
      const priced = await checkout.price([2], WRONG_CODE)
      expect({ status: priced.status, body: priced.body }).toEqual({ status: 409, body: NOT_VALID })
    })

    it('tells a discount code and why it can’t be used', async () => {
      const { code } = await createCode(app, { kind: 'percent', value: 2000 })
      expect((await check(code).expect(200)).body).toEqual({ kind: 'discount', reason: null, ...NOTHING })
      const { code: tennis } = await createCode(app, {
        kind: 'percent',
        value: 2000,
        activityId: CATALOGUE_IDS.activities.tenis,
      })
      expect((await check(tennis).expect(200)).body.reason).toBe('not_for_activity')
      // The desk names no activity.
      expect((await deskCheck(tennis).expect(200)).body).toEqual({ kind: 'discount', reason: null, ...NOTHING })
      expect(await attempts()).toBe(0)
    })

    describe('a voucher', () => {
      const VOUCHER_CODE = 'ABCD-EFGH-JKMN-PQRS'
      const voucher = (extra: { validUntil?: Date; voidedAt?: Date; code?: string }) =>
        onJih(async (tx) => {
          const product = await tx.product.findFirst({ where: { centreId: JIH, kind: 'gift_voucher' } })
          const { id: productId } =
            product ??
            (await tx.product.create({
              data: {
                centreId: JIH,
                kind: 'gift_voucher',
                name: 'Poukaz',
                priceMinor: 50_000,
                vatRateBp: 0,
                voucherValueMinor: 50_000,
              },
            }))
          const { code, ...rest } = extra
          return tx.giftVoucher.create({
            data: {
              centreId: JIH,
              productId,
              currency: 'CZK',
              faceValueMinor: 50_000,
              codeHash: voucherCodeHash(code ?? VOUCHER_CODE),
              codeLast4: 'PQRS',
              ...rest,
            },
          })
        })
      /** The money a sale would post: `voucher_issue` on an order of its own. */
      const fund = async (voucherId: string, amountMinor: number) => {
        const order = await onJih(async (tx) => {
          const { id: orderId } = await app.get(OrdersService).createDraft(tx, {
            centreId: JIH,
            payerProfileId: PEOPLE_IDS.jihTrusted,
            currency: 'CZK',
            createdByStaffId: null,
            part: { purpose: 'charge', amountMinor, dueAt: new Date(NOW) },
            updatedBy: null,
          })
          const { id: orderDuePartId } = await tx.orderDuePart.findFirstOrThrow({ where: { orderId } })
          return { orderId, orderDuePartId }
        })
        await asApp(db, JIH, (tx) =>
          app.get(LedgerService).post(tx, {
            ...saleEntries({ ...order, holding: { kind: 'gift_voucher', voucherId }, amountMinor }),
            actor: { kind: 'system', staffId: null },
            occurredAt: new Date(NOW),
          }),
        )
      }

      it('answers its figures at the desk only, and matches in any spacing', async () => {
        const { id } = await voucher({ code: 'AAAA-BBBB-CCCC-0001' })
        await fund(id, 50_000)
        expect((await check('aaaa bbbb cccc 0001').expect(200)).body).toEqual({
          kind: 'voucher',
          reason: null,
          ...NOTHING,
        })
        expect((await deskCheck('AAAABBBBCCCC0001').expect(200)).body).toEqual({
          kind: 'voucher',
          reason: null,
          last4: 'PQRS',
          remainingMinor: 50_000,
          validUntil: null,
        })
      })

      it('says when it is empty, expired or voided, and counts no failure', async () => {
        await voucher({ code: 'AAAA-BBBB-CCCC-0002' })
        expect((await check('AAAA-BBBB-CCCC-0002')).body).toMatchObject({ kind: 'voucher', reason: 'empty' })
        const expired = await voucher({ code: 'AAAA-BBBB-CCCC-0003', validUntil: new Date('2026-11-09') })
        await fund(expired.id, 100)
        expect((await check('AAAA-BBBB-CCCC-0003')).body).toMatchObject({ kind: 'voucher', reason: 'expired' })
        const voided = await voucher({ code: 'AAAA-BBBB-CCCC-0004', voidedAt: new Date(NOW) })
        await fund(voided.id, 100)
        expect((await check('AAAA-BBBB-CCCC-0004')).body).toMatchObject({ kind: 'voucher', reason: 'empty' })
        expect(await attempts()).toBe(0)
      })

      it('in the discount field it is refused, uncounted', async () => {
        const { id } = await voucher({ code: 'AAAA-BBBB-CCCC-0005' })
        await fund(id, 100)
        const res = await checkout.price([2], 'AAAA-BBBB-CCCC-0005')
        expect(res.body).toEqual(NOT_VALID)
        expect(await attempts()).toBe(0)
      })

      it('another centre’s voucher reads as wrong', async () => {
        const res = await inCentre(db, CENTRE_IDS.sever, async (tx) => {
          const product = await tx.product.create({
            data: {
              centreId: CENTRE_IDS.sever,
              kind: 'gift_voucher',
              name: 'Poukaz',
              priceMinor: 100,
              vatRateBp: 0,
              voucherValueMinor: 100,
            },
          })
          return tx.giftVoucher.create({
            data: {
              centreId: CENTRE_IDS.sever,
              productId: product.id,
              currency: 'CZK',
              faceValueMinor: 100,
              codeHash: voucherCodeHash('SEVE-RSEV-ERSE-0001'),
              codeLast4: '0001',
            },
          })
        })
        expect(res.id).toBeTruthy()
        expect((await check('SEVE-RSEV-ERSE-0001').expect(200)).body.reason).toBe('not_valid')
      })
    })
  })

  describe('10 failures from one profile', () => {
    const blocksAfterTen = async (attempt: () => request.Test) => {
      for (let i = 1; i <= 10; i += 1) {
        const res = await attempt()
        expect(res.status).toBeLessThan(429)
        expect(await attempts()).toBe(i)
      }
      const res = await attempt()
      expect({ status: res.status, body: res.body }).toEqual({ status: 429, body: BLOCKED })
      expect(await attempts()).toBe(10)
    }

    it('block with /codes/check', async () => {
      await blocksAfterTen(() => check(WRONG_CODE))
    })

    it('block with /booking/price: the rows survive the refusal’s rollback', async () => {
      await blocksAfterTen(() => checkout.price([2], WRONG_CODE))
    })

    it('block with confirm: the rows survive, and nothing else the refused confirm did', async () => {
      const priced = await checkout.price([2]).expect(200)
      const { orderId, bookingIds } = await checkout.hold([2])
      await blocksAfterTen(() =>
        checkout.confirm(orderId, priced.body.fingerprint, WRONG_CODE, priced.body.remainderMinor),
      )
      const row = await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: bookingIds[0] ?? '' } }))
      expect(row.status).toBe('held')
      expect(
        await onJih((tx) =>
          tx.codeAttempt.findMany({
            where: { centreId: JIH },
            select: { customerProfileId: true },
            distinct: ['customerProfileId'],
            orderBy: { customerProfileId: 'asc' },
          }),
        ),
      ).toEqual([{ customerProfileId: PEOPLE_IDS.jihCustomer }])
    })

    it('count across routes, and refuse a right code during the block', async () => {
      const { code } = await createCode(app, { kind: 'percent', value: 2000 })
      await checkout.price([2], code).expect(200)
      for (let i = 0; i < 5; i += 1) await check(WRONG_CODE).expect(200)
      for (let i = 0; i < 5; i += 1) await checkout.price([2], WRONG_CODE).expect(409)
      const right = await checkout.price([2], code)
      expect({ status: right.status, body: right.body }).toEqual({ status: 429, body: BLOCKED })
      await check(code).expect(429)
    })

    it('don’t block another profile behind the same address', async () => {
      for (let i = 0; i < 10; i += 1) await check(WRONG_CODE).expect(200)
      await check(WRONG_CODE).expect(429)
      await check(WRONG_CODE, 'test-customer-watch').expect(200)
    })

    it('spread over more than 5 minutes don’t block', async () => {
      const start = new Date(NOW).getTime()
      for (let i = 0; i < 9; i += 1) await check(WRONG_CODE).expect(200)
      at(start + 5 * MINUTE_MS + 1000)
      await check(WRONG_CODE).expect(200)
      await check(WRONG_CODE).expect(200)
      await check(WRONG_CODE).expect(200)
    })

    it('lift 15 minutes after the last failure, not before', async () => {
      const { code } = await createCode(app, { kind: 'percent', value: 2000 })
      for (let i = 0; i < 10; i += 1) await check(WRONG_CODE).expect(200)
      const last = new Date(NOW).getTime()
      at(last + 15 * MINUTE_MS - 1000)
      await check(code).expect(429)
      at(last + 15 * MINUTE_MS)
      await check(code).expect(200)
    })
  })

  describe('30 failures from one address', () => {
    it('block customers behind it, but not the desk on the same network, which counts per staff account', async () => {
      const wrong = (identity: TestUsername) =>
        request(app.getHttpServer())
          .post(CHECK)
          .set(getAuthHeader(identity))
          .send({ code: WRONG_CODE, activityId: SQUASH })
      for (const identity of ['test-customer', 'test-customer-watch', 'test-customer-trusted'] as const)
        for (let i = 0; i < 10; i += 1) await wrong(identity).expect(200)
      const behind = await wrong('test-customer-limited')
      expect({ status: behind.status, body: behind.body }).toEqual({ status: 429, body: BLOCKED })
      expect((await deskCheck(WRONG_CODE).expect(200)).body.reason).toBe('not_valid')
    })

    it('30 wrong codes from a staff account block that account, and not its colleague or the customers', async () => {
      for (let i = 0; i < 30; i += 1) {
        const res = await deskCheck(WRONG_CODE).expect(200)
        expect(res.body.reason).toBe('not_valid')
      }
      expect(await onJih((tx) => tx.codeAttempt.count({ where: { centreId: JIH, customerProfileId: null } }))).toBe(30)
      const res = await deskCheck(WRONG_CODE)
      expect({ status: res.status, body: res.body }).toEqual({ status: 429, body: BLOCKED })
      await check(WRONG_CODE).expect(200)
      const colleague = await request(app.getHttpServer())
        .post(DESK_CHECK)
        .set(getAuthHeader('test-reception-refund'))
        .send({ code: WRONG_CODE })
      expect(colleague.status).toBe(200)
    })
  })

  it('counts no failure on a route whose refusal is not about the code', async () => {
    const { code } = await createCode(app, { kind: 'percent', value: 2000 })
    const { orderId } = await checkout.hold([2])
    await checkout.confirm(orderId, '0'.repeat(64), code).expect(409)
    expect(await attempts()).toBe(0)
  })
})
