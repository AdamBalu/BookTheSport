import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { expiresOn } from '../../src/sales/credit/credit-rules'
import { creditExpiryEntries, postLedger } from '../../src/sales/ledger/posting'
import { createTestApp } from '../create-app'
import { clearCredit, plantAnonymised, plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'

const JIH = CENTRE_IDS.jih
const JANA = PEOPLE_IDS.jihCustomer
const DUPLICATE = PEOPLE_IDS.walkIn
const restoreUrl = (id: string) => centreUrl('jih', `/customers/${id}/credit/restore-expired`)
const EXPIRED_AT = new Date('2026-09-01T10:00:00.000Z')

/** CRD-5, credit design §2.8: puts back only what expiry took, once, and an admin's name is on it. */
describe('DeskCreditController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: Parameters<typeof inCentre<T>>[2]) => inCentre(db, JIH, fn)
  const restore = (id: string, expectedMinor = 50_000) =>
    request(app.getHttpServer()).post(restoreUrl(id)).set(getAuthHeader('test-centre-admin')).send({ expectedMinor })
  /** A balance that lapsed: 500 Kč in and the same 500 Kč out. */
  const plantExpired = (profileId: string = JANA, amountMinor = 50_000) =>
    onJih(async (tx) => {
      await plantCredit(tx, profileId, amountMinor, new Date('2025-08-01T10:00:00.000Z'))
      await postLedger(tx, {
        kind: 'credit_expiry',
        actor: { kind: 'system', staffId: null },
        occurredAt: EXPIRED_AT,
        entries: creditExpiryEntries(profileId, amountMinor),
      })
    })

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
  })

  afterEach(async () => {
    await onJih(async (tx) => {
      await clearCredit(tx, JIH)
      await tx.auditLogEntry.deleteMany({ where: { centreId: JIH, entityType: 'CreditExpiryRestore' } })
      await tx.customerProfile.updateMany({
        where: { id: DUPLICATE },
        data: { mergedIntoId: null, mergedAt: null },
      })
      await tx.centreSettings.update({ where: { centreId: JIH }, data: { creditExpiryMonths: null } })
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('[POST] /customers/:customerId/credit/restore-expired', () => {
    it('reverses the net by the same kind, whole, as this admin, and answers the card', async () => {
      await plantExpired()

      const res = await restore(JANA)

      expect(res.status).toBe(200)
      expect(res.body).toEqual(
        expect.objectContaining({ balanceMinor: 50_000, availableMinor: 50_000, restorableMinor: 0 }),
      )
      const entries = await onJih((tx) =>
        tx.ledgerEntry.findMany({
          where: {
            centreId: JIH,
            transaction: { kind: 'credit_expiry', actorKind: 'staff' },
          },
          select: {
            amountMinor: true,
            account: { select: { kind: true } },
            transaction: { select: { actorStaffId: true } },
          },
          orderBy: { amountMinor: 'asc' },
        }),
      )
      expect(entries).toEqual([
        {
          amountMinor: -50_000n,
          account: { kind: 'customer_credit' },
          transaction: { actorStaffId: expect.any(String) },
        },
        {
          amountMinor: 50_000n,
          account: { kind: 'credit_breakage' },
          transaction: { actorStaffId: expect.any(String) },
        },
      ])
    })

    it('moves the anchor, so the money cannot lapse again the next night', async () => {
      await plantExpired()
      await onJih((tx) => tx.centreSettings.update({ where: { centreId: JIH }, data: { creditExpiryMonths: 12 } }))

      const res = await restore(JANA)

      expect(res.body.expiresOn).toBe(addDays(expiresOn(todayIn('Europe/Prague', new Date()), 12), 1))
    })

    it('reaches what lapsed on a merged duplicate, onto the survivor, once: it can never mint money', async () => {
      await plantExpired(DUPLICATE)
      await onJih((tx) =>
        tx.customerProfile.update({ where: { id: DUPLICATE }, data: { mergedIntoId: JANA, mergedAt: new Date() } }),
      )

      const res = await restore(JANA)

      expect(res.status).toBe(200)
      expect(res.body).toEqual(expect.objectContaining({ balanceMinor: 50_000, restorableMinor: 0 }))
      expect((await restore(JANA)).body).toMatchObject({ code: 'CREDIT_NOTHING_EXPIRED' })
      const netOfExpiry = await onJih((tx) =>
        tx.ledgerEntry.aggregate({
          where: { centreId: JIH, transaction: { kind: 'credit_expiry' }, account: { kind: 'credit_breakage' } },
          _sum: { amountMinor: true },
        }),
      )
      expect(netOfExpiry._sum.amountMinor).toBe(0n)
    })

    it('answers 409 CREDIT_NOTHING_EXPIRED to a second call', async () => {
      await plantExpired()
      await restore(JANA)

      const second = await restore(JANA)

      expect(second.status).toBe(409)
      expect(second.body.code).toBe('CREDIT_NOTHING_EXPIRED')
    })

    it('answers 409 CREDIT_NOTHING_EXPIRED when nothing ever lapsed', async () => {
      await onJih((tx) => plantCredit(tx, JANA, 50_000, EXPIRED_AT))

      const res = await restore(JANA)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('CREDIT_NOTHING_EXPIRED')
    })

    it('answers 409 CONFLICT to a figure that is no longer what lapsed, and posts nothing', async () => {
      await plantExpired()

      const res = await restore(JANA, 40_000)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('CONFLICT')
      expect(await onJih((tx) => tx.ledgerTransaction.count({ where: { centreId: JIH, actorKind: 'staff' } }))).toBe(0)
    })

    it('writes one audit row with the amount alone', async () => {
      await plantExpired()

      await restore(JANA)

      const rows = await onJih((tx) =>
        tx.auditLogEntry.findMany({ where: { centreId: JIH, entityType: 'CreditExpiryRestore' } }),
      )
      expect(rows).toHaveLength(1)
      expect(rows[0]).toEqual(
        expect.objectContaining({
          oldValues: null,
          newValues: { amountMinor: 50_000, customerProfileId: JANA },
        }),
      )
    })

    it('answers 409 CUSTOMER_MERGED [survivor] for a merged duplicate', async () => {
      await onJih((tx) =>
        tx.customerProfile.update({ where: { id: DUPLICATE }, data: { mergedIntoId: JANA, mergedAt: EXPIRED_AT } }),
      )

      const res = await restore(DUPLICATE)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('CUSTOMER_MERGED')
      expect(res.body.details).toEqual([JANA])
    })

    it('answers 409 CREDIT_UNAVAILABLE for an anonymised person', async () => {
      const anonymised = await onJih((tx) => plantAnonymised(tx, JIH, EXPIRED_AT))
      await plantExpired(anonymised)

      const res = await restore(anonymised)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('CREDIT_UNAVAILABLE')
      await onJih((tx) => clearCredit(tx, JIH))
      await onJih((tx) => tx.customerProfile.delete({ where: { id: anonymised } }))
    })

    it('answers 404 for an unknown customer', async () => {
      const res = await restore(randomUUID())

      expect(res.status).toBe(404)
    })

    it.each([
      [{}, 'expectedMinor must not be less than 1'],
      [{ expectedMinor: 0 }, 'expectedMinor must not be less than 1'],
      [{ expectedMinor: 1.5 }, 'expectedMinor must be an integer number'],
      [{ expectedMinor: 1, extra: 1 }, 'property extra should not exist'],
    ])('answers 400 to %j', async (body, message) => {
      const res = await request(app.getHttpServer())
        .post(restoreUrl(JANA))
        .set(getAuthHeader('test-centre-admin'))
        .send(body)

      expect(res.status).toBe(400)
      expect(JSON.stringify(res.body)).toContain(message)
    })

    it('is for a centre admin only: signed out 401, customer 404, reception 403', async () => {
      await expectStaffProtected(app, 'post', restoreUrl(JANA), { minRole: StaffRoleEnum.CENTRE_ADMIN })
    })

    it("answers 404 for another centre's customer", async () => {
      await expectForeignCentre404(app, 'post', restoreUrl(PEOPLE_IDS.severCustomer), { expectedMinor: 1 })
    })
  })
})
