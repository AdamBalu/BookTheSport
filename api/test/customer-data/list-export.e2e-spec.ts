import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { AUDIT_LOG_TAG } from '../../src/audit/log/audit-log.controller'
import { PersonalDataAccessService } from '../../src/audit/personal-data-access.service'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { CUSTOMER_LIST_EXPORT_PATH } from '../../src/customer-data/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createCardTestApp, JIH } from '../customer-desk/card-fixtures'
import { deskProfile } from '../customer-desk/customer-fixtures'
import { plantCredit } from '../sales/credit-fixtures'
import { anonymiseProfile } from '../utils/anonymised.utils'
import { accountIdOf, getAuthHeader, platformAdminToken } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const URL = centreUrl('jih', `/${CUSTOMERS_TAG}/${CUSTOMER_LIST_EXPORT_PATH}`)
const BOM = '﻿'
const CRLF = '\r\n'
const HEADER = 'Číslo zákazníka;Jméno;Příjmení;E-mail;Telefon;Jazyk;Skupiny;Marketingový souhlas;Vytvořeno;Kredit'
const G = PRICING_IDS.groups
const GROUP = randomUUID()
const CREATED = new Date('2026-03-10T22:30:00.000Z')
const TODAY_VALID = { validFrom: new Date('2020-01-01T00:00:00.000Z'), source: 'manual' as const }

/**
 * XC-16, XC-14 (customer-data-gdpr design §2.5, §13.14, §11 T3): the list as a CSV, for the centre admin or reception with
 * the Export permission. One audit entry, one access row per profile, in the same transaction; formula injection is
 * neutralised; merged and anonymised profiles are absent.
 */
describe('CustomerExportController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let formula: string
  let member: string
  let merged: string
  let anonymised: string
  let formulaNumber: string
  let memberNumber: string

  const numberOf = async (id: string) =>
    (await db.customerProfile.findUniqueOrThrow({ where: { id }, select: { customerNumber: true } })).customerNumber

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    formula = await deskProfile(db, JIH, {
      firstName: '=SUM(A1)',
      lastName: '-Útok;Dvojí',
      email: '=cmd@example.cz',
      phoneE164: '+420731000551',
    })
    member = await deskProfile(db, JIH, {
      firstName: 'Běla',
      lastName: 'Řádná',
      email: 'bela.radna@example.cz',
      phoneE164: '+420731000552',
    })
    merged = await deskProfile(db, JIH, { firstName: 'Sloučený', lastName: 'Zůstává', mergedIntoId: member })
    anonymised = await deskProfile(db, JIH, { firstName: 'Odešlý', lastName: 'Zákazník' })
    await deskProfile(db, CENTRE_IDS.sever, { firstName: 'Severní', lastName: 'Cizinec' })
    await inCentre(db, JIH, async (tx) => {
      await anonymiseProfile(tx, anonymised, CREATED)
      await tx.customerProfile.updateMany({ where: { id: { in: [formula, member] } }, data: { createdAt: CREATED } })
      await tx.customerGroup.create({
        data: {
          id: GROUP,
          centreId: JIH,
          name: 'Exportní',
          sortOrder: 0,
          joinRule: 'manual',
          validityKind: 'permanent',
        },
      })
      const membership = { centreId: JIH, ...TODAY_VALID }
      await tx.customerGroupMembership.createMany({
        data: [
          { ...membership, customerProfileId: formula, groupId: GROUP },
          { ...membership, customerProfileId: member, groupId: GROUP },
          { ...membership, customerProfileId: member, groupId: G.seniori },
          // Not today: expired, and revoked.
          {
            ...membership,
            customerProfileId: member,
            groupId: G.studenti,
            validUntil: new Date('2021-01-01T00:00:00.000Z'),
          },
          { ...membership, customerProfileId: member, groupId: G.vsLiga, revokedAt: CREATED },
          { ...membership, customerProfileId: anonymised, groupId: GROUP },
        ],
      })
      const consent = { centreId: JIH, kind: 'marketing' as const, source: 'desk' as const }
      await tx.consentRecord.createMany({
        data: [
          { ...consent, customerProfileId: member, granted: false, givenAt: new Date('2026-01-01T09:00:00.000Z') },
          { ...consent, customerProfileId: member, granted: true, givenAt: new Date('2026-02-01T09:00:00.000Z') },
          { ...consent, customerProfileId: formula, granted: true, givenAt: new Date('2026-01-01T09:00:00.000Z') },
          { ...consent, customerProfileId: formula, granted: false, givenAt: new Date('2026-02-01T09:00:00.000Z') },
        ],
      })
    })
    formulaNumber = await numberOf(formula)
    memberNumber = await numberOf(member)
    await inCentre(db, JIH, (tx) => plantCredit(tx, member, 123_450, CREATED))
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  const call = (body: object = {}, identity: 'test-centre-admin' | 'test-reception-refund' = 'test-centre-admin') =>
    request(app.getHttpServer()).post(URL).set(getAuthHeader(identity)).send(body)
  const liveCount = () =>
    inCentre(db, JIH, (tx) =>
      tx.customerProfile.count({ where: { centreId: JIH, mergedIntoId: null, anonymisedAt: null } }),
    )
  const exportRows = () =>
    inCentre(db, JIH, (tx) =>
      tx.personalDataAccess.findMany({
        where: { kind: 'export' },
        select: { actorAccountId: true, customerProfileId: true },
      }),
    )
  const audit = () =>
    inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.findMany({
        where: { entityType: 'CustomerExport' },
        select: { actorAccountId: true, actorKind: true, entityId: true, oldValues: true, newValues: true },
        orderBy: { id: 'asc' },
      }),
    )

  describe('[POST] /customers/export', () => {
    it('answers one group as a CSV for Excel in Czech, today only, a formula neutralised', async () => {
      const res = await call({ groupId: GROUP }).expect(200)
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8')
      expect(res.headers['content-disposition']).toBe('attachment; filename="bookthesport-customers-jih.csv"')
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.text).toBe(
        [
          `${BOM}${HEADER}`,
          // Folded last name: "-Útok" before "Řádná" after the fold; the semicolon quoted, the formula an apostrophe.
          `${formulaNumber};"'=SUM(A1)";"'-Útok;Dvojí";"'=cmd@example.cz";+420731000551;cs;Exportní;ne;2026-03-10;0,00`,
          `${memberNumber};Běla;Řádná;bela.radna@example.cz;+420731000552;cs;Exportní, Senioři 65+;ano;2026-03-10;1234,50`,
          '',
        ].join(CRLF),
      )
    })

    it('answers every live customer with no filter, without a merged or an anonymised one', async () => {
      const res = await call().expect(200)
      const lines = res.text.split(CRLF)
      expect(lines.at(0)).toBe(`${BOM}${HEADER}`)
      expect(lines.at(-1)).toBe('')
      expect(lines).toHaveLength((await liveCount()) + 2)
      for (const absent of ['Sloučený', 'Odešlý', 'Anonymizovaný', 'Severní'])
        expect({ absent, present: res.text.includes(absent) }).toEqual({ absent, present: false })
    })

    it('answers the whole list to a request with no body at all', async () => {
      const res = await request(app.getHttpServer()).post(URL).set(getAuthHeader('test-centre-admin')).expect(200)
      expect(res.text.split(CRLF)).toHaveLength((await liveCount()) + 2)
    })

    it('treats the default group as no filter, as the list does', async () => {
      const group = await inCentre(db, JIH, (tx) =>
        tx.customerGroup.findFirstOrThrow({ where: { centreId: JIH, joinRule: 'automatic' }, select: { id: true } }),
      )
      const res = await call({ groupId: group.id }).expect(200)
      expect(res.text.split(CRLF)).toHaveLength((await liveCount()) + 2)
    })

    it('writes one audit entry with no personal value and one access row per exported profile', async () => {
      const before = await exportRows()
      const auditBefore = await audit()
      await call({ groupId: GROUP }, 'test-reception-refund').expect(200)
      const actor = await accountIdOf(db, 'test-reception-refund')
      const rows = (await exportRows()).slice(before.length)
      expect(rows.map((row) => row.customerProfileId).sort()).toEqual([formula, member].sort())
      expect(rows.every((row) => row.actorAccountId === actor)).toBe(true)
      expect((await audit()).slice(auditBefore.length)).toEqual([
        {
          actorAccountId: actor,
          actorKind: 'staff',
          entityId: JIH,
          oldValues: null,
          newValues: { format: 'csv', groupId: GROUP, rowCount: 2 },
        },
      ])
      for (const profile of [merged, anonymised])
        expect(rows.some((row) => row.customerProfileId === profile)).toBe(false)
    })

    it('shows on the audit log as its one summary row, not as a row per profile', async () => {
      await call({ groupId: GROUP }).expect(200)
      const res = await request(app.getHttpServer())
        .get(centreUrl('jih', `/${AUDIT_LOG_TAG}`))
        .set(getAuthHeader('test-centre-admin'))
        .expect(200)
      const actions = (res.body as { data: { action: string }[] }).data.map((row) => row.action)
      expect(actions).toContain('CustomerExport.created')
      expect(actions).not.toContain('View.export')
    })

    it('answers nothing when the log fails: no export without its log', async () => {
      const auditBefore = await audit()
      jest.spyOn(PersonalDataAccessService.prototype, 'recordExport').mockRejectedValueOnce(new Error('log failed'))
      await call().expect(500)
      expect(await audit()).toEqual(auditBefore)
    })

    describe('security', () => {
      it('is a staff route from reception up', async () => {
        await expectStaffProtected(app, 'post', URL, { minRole: StaffRoleEnum.RECEPTION })
      })

      it('refuses reception without the Export permission, and logs nothing', async () => {
        const before = await exportRows()
        const auditBefore = await audit()
        const res = await request(app.getHttpServer()).post(URL).set(getAuthHeader('test-reception')).expect(403)
        expect(res.body).toEqual({
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'An export needs the Export permission.',
        })
        expect(await exportRows()).toEqual(before)
        expect(await audit()).toEqual(auditBefore)
      })

      it("answers 404 for another centre's group and an unknown one", async () => {
        const foreign = await inCentre(db, CENTRE_IDS.sever, (tx) =>
          tx.customerGroup.findFirstOrThrow({ where: { centreId: CENTRE_IDS.sever }, select: { id: true } }),
        )
        await expectForeignCentre404(app, 'post', URL, { groupId: foreign.id })
        await expectForeignCentre404(app, 'post', URL, { groupId: randomUUID() })
      })

      it('admits no staff of another centre', async () => {
        const res = await request(app.getHttpServer()).post(URL).set(getAuthHeader('test-sever-reception'))
        expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
          status: 404,
          code: 'NOT_FOUND',
        })
      })

      it('admits no support reader, not even with an active grant', async () => {
        try {
          await createSupportGrant(db, 'active')
          const res = await request(app.getHttpServer()).post(URL).set(platformAdminToken())
          expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
            status: 404,
            code: 'NOT_FOUND',
          })
        } finally {
          await deleteSupportGrants(db)
        }
      })

      it('rejects undeclared properties and a group that is no id', async () => {
        const extra = await call({ centreId: JIH, groupId: 'x' }).expect(400)
        expect(extra.body).toEqual({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          message: 'The request is invalid.',
          details: ['property centreId should not exist', 'groupId must be a UUID'],
        })
      })
    })
  })
})
