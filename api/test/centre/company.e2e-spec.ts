import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CompanyService } from '../../src/centre/company/company.service'
import { COMPANY_PATH, NUMBER_SERIES_PATH } from '../../src/centre/company/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { asApp, centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { expectStaffProtected } from '../utils/security.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const COMPANY = `/${COMPANY_PATH}`
const SERIES = `/${NUMBER_SERIES_PATH}`

const EMPTY_JIH = {
  legalName: '',
  ico: null,
  dic: null,
  addressLines: [] as string[],
  country: 'CZ',
  vatPayer: false,
  currency: 'CZK',
  complete: false,
}

describe('CompanyController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let adminAccountId: string

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedDefaultNumberSeries(db)
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
  })

  beforeEach(async () => {
    for (const centreId of [JIH, SEVER]) {
      await inCentre(db, centreId, async (tx) => {
        await tx.centreCompany.deleteMany({ where: { centreId } })
        await tx.auditLogEntry.deleteMany({ where: { centreId, entityType: 'CentreCompany' } })
      })
    }
  })

  afterAll(async () => {
    await app.close()
  })

  const call = (
    method: 'get' | 'patch',
    path: string,
    body?: object,
    identity: Parameters<typeof getAuthHeader>[0] = 'test-centre-admin',
  ) => {
    const req = request(app.getHttpServer())[method](centreUrl('jih', path)).set(getAuthHeader(identity))
    return body ? req.send(body) : req
  }
  const patch = (body: object) => call('patch', COMPANY, body)
  const companyRows = (centreId: string) =>
    inCentre(db, centreId, (tx) => tx.centreCompany.count({ where: { centreId } }))
  const auditEntries = () =>
    inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.findMany({
        where: { centreId: JIH, entityType: 'CentreCompany' },
        orderBy: { createdAt: 'asc' },
        select: { actorAccountId: true, entityType: true, oldValues: true, newValues: true },
      }),
    )

  describe('access', () => {
    it('is centre-admin only on all four routes', async () => {
      const guard = { minRole: StaffRoleEnum.CENTRE_ADMIN }
      await expectStaffProtected(app, 'get', centreUrl('jih', COMPANY), guard)
      await expectStaffProtected(app, 'patch', centreUrl('jih', COMPANY), guard)
      await expectStaffProtected(app, 'get', centreUrl('jih', SERIES), guard)
      await expectStaffProtected(app, 'patch', centreUrl('jih', `${SERIES}/receipt`), guard)
    })

    it('answers no-store, as money settings must not sit in a cache', async () => {
      const res = await call('get', COMPANY).expect(200)
      expect(res.headers['cache-control']).toBe('no-store')
    })
  })

  describe(`[GET] ${COMPANY}`, () => {
    it('reads empty before the first save, with the country the currency hints at, and writes nothing', async () => {
      expect((await call('get', COMPANY).expect(200)).body).toEqual(EMPTY_JIH)
      const sever = await request(app.getHttpServer())
        .get(centreUrl('sever', COMPANY))
        .set(getAuthHeader('test-sever-admin'))
        .expect(200)
      expect(sever.body).toEqual({ ...EMPTY_JIH, country: 'SK', currency: 'EUR' })
      expect(await companyRows(JIH)).toBe(0)
    })
  })

  describe(`[PATCH] ${COMPANY}`, () => {
    it('saves one field per request, keeps the others, and audits only what changed', async () => {
      const first = await patch({ legalName: '  Sportcentrum Jih s.r.o.\n' }).expect(200)
      expect(first.body).toEqual({ ...EMPTY_JIH, legalName: 'Sportcentrum Jih s.r.o.' })

      const second = await patch({ dic: 'CZ12345678' }).expect(200)
      expect(second.body).toEqual({ ...EMPTY_JIH, legalName: 'Sportcentrum Jih s.r.o.', dic: 'CZ12345678' })

      expect(await auditEntries()).toEqual([
        {
          actorAccountId: adminAccountId,
          entityType: 'CentreCompany',
          oldValues: null,
          newValues: {
            legalName: 'Sportcentrum Jih s.r.o.',
            ico: null,
            dic: null,
            addressLines: [],
            country: 'CZ',
            vatPayer: false,
          },
        },
        {
          actorAccountId: adminAccountId,
          entityType: 'CentreCompany',
          oldValues: { dic: null },
          newValues: { dic: 'CZ12345678' },
        },
      ])
      const row = await inCentre(db, JIH, (tx) => tx.centreCompany.findFirstOrThrow({ where: { centreId: JIH } }))
      expect(row.updatedBy).toBe(adminAccountId)
    })

    it('saves the country, the VAT flag and the address lines, trimmed', async () => {
      const res = await patch({ country: 'SK' }).expect(200)
      expect(res.body.country).toBe('SK')
      expect((await patch({ vatPayer: true }).expect(200)).body.vatPayer).toBe(true)
      const address = await patch({ addressLines: [' Hlavní 1 ', '110 00 Praha'] }).expect(200)
      expect(address.body.addressLines).toEqual(['Hlavní 1', '110 00 Praha'])
    })

    it('writes neither a row nor an entry for an empty body, nor an entry for a change to nothing', async () => {
      expect((await patch({}).expect(200)).body).toEqual(EMPTY_JIH)
      expect(await companyRows(JIH)).toBe(0)
      await patch({ legalName: 'Jih' }).expect(200)
      await patch({ legalName: 'Jih' }).expect(200)
      expect(await auditEntries()).toHaveLength(1)
    })

    it('flips complete with the last required field, and back when one goes', async () => {
      await patch({ legalName: 'Jih' }).expect(200)
      expect((await patch({ ico: '12345678' }).expect(200)).body.complete).toBe(false)
      expect((await patch({ addressLines: ['Hlavní 1'] }).expect(200)).body.complete).toBe(true)
      expect((await call('get', COMPANY).expect(200)).body.complete).toBe(true)
      expect((await patch({ ico: null }).expect(200)).body.complete).toBe(false)
      expect((await patch({ ico: '12345678' }).expect(200)).body.complete).toBe(true)
    })

    it('counts all three series as required, and the gate reads through a given transaction', async () => {
      await patch({ legalName: 'Jih', ico: '12345678', addressLines: ['Hlavní 1'] }).expect(200)
      const company = app.get(CompanyService)
      const asJih = () => asApp(db, JIH, (tx) => company.isComplete(tx))
      expect(await asJih()).toBe(true)
      expect(await asApp(db, SEVER, (tx) => company.isComplete(tx))).toBe(false)

      await inCentre(db, JIH, (tx) => tx.numberSeries.deleteMany({ where: { centreId: JIH, kind: 'credit_note' } }))
      try {
        expect(await asJih()).toBe(false)
        expect((await call('get', COMPANY).expect(200)).body.complete).toBe(false)
      } finally {
        await seedDefaultNumberSeries(db)
      }
    })

    it('does not touch another centre', async () => {
      await patch({ legalName: 'Jih' }).expect(200)
      expect(await companyRows(SEVER)).toBe(0)
    })

    it('validates the field and rejects undeclared properties, the currency among them', async () => {
      const validation = async (body: object, details: string[]) => {
        const res = await patch(body).expect(400)
        expect(res.body).toEqual({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          message: 'The request is invalid.',
          details,
        })
      }
      await validation({ legalName: '  ' }, ['legalName must be longer than or equal to 1 characters'])
      await validation({ ico: '1234567' }, ['ico must match /^\\d{8}$/ regular expression'])
      await validation({ dic: 'cz12345678' }, ['dic must match /^[A-Z]{2}\\d{8,12}$/ regular expression'])
      await validation({ addressLines: [] }, ['addressLines must contain at least 1 elements'])
      await validation({ addressLines: ['1', '2', '3', '4', '5'] }, [
        'addressLines must contain no more than 4 elements',
      ])
      await validation({ country: 'AT' }, ['country must be one of the following values: CZ, SK'])
      await validation({ vatPayer: 'yes' }, ['vatPayer must be a boolean value'])
      await validation({ currency: 'EUR' }, ['property currency should not exist'])
      expect(await companyRows(JIH)).toBe(0)
    })
  })
})
