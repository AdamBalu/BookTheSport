import { BadRequestException, Controller, Get, INestApplication, Module, Post } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { Public } from '../../src/auth/authentication/public.decorator'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { Needs } from '../../src/tenancy/needs.decorator'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestApp } from '../create-app'
import { centreUrl, seedTestCentres, TEST_BASE_DOMAIN } from '../utils/centre.utils'

const PROBE_PATH = '/tenancy-probe'
const FAILED_WRITE = 'The probe write is rolled back.'

/** Spec-local: what a centre-scoped handler sees inside the real request pipeline. */
@Public()
@Needs.core()
@Controller(PROBE_PATH.slice(1))
class TenancyProbeController {
  constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>) {}

  @Get()
  async get() {
    const [session] = await this.txHost.tx.$queryRaw<{ role: string; centreId: string }[]>`
      SELECT current_user::text AS role, current_setting('app.centre_id', true) AS "centreId"`
    const sites = await this.txHost.tx.centreSite.findMany({ select: { centreId: true } })
    return { ...session, siteCentreIds: sites.map((site) => site.centreId) }
  }

  @Post()
  async failAfterWrite(): Promise<void> {
    await this.txHost.tx.centreSite.updateMany({ data: { tertiaryColor: '#000000' } })
    throw new BadRequestException(FAILED_WRITE)
  }
}

@Module({ controllers: [TenancyProbeController] })
class TenancyProbeModule {}

describe('TenantTransactionInterceptor and TenantDb', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp({ imports: [TenancyProbeModule] })
    db = await seedTestCentres(app)
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())

  it('runs a request as bts_app with app.centre_id set, so RLS shows only that centre', async () => {
    const res = await api().get(centreUrl('jih', PROBE_PATH))
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ role: 'bts_app', centreId: CENTRE_IDS.jih, siteCentreIds: [CENTRE_IDS.jih] })
  })

  it('runs a host-resolved request under its own centre', async () => {
    const res = await api().get(PROBE_PATH).set('Host', `sever.${TEST_BASE_DOMAIN}`)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ role: 'bts_app', centreId: CENTRE_IDS.sever, siteCentreIds: [CENTRE_IDS.sever] })
  })

  it('leaves neither the role nor the centre behind on the connection', async () => {
    await api().get(centreUrl('jih', PROBE_PATH)).expect(200)
    const [session] = await db.$queryRaw<{ role: string; centreId: string | null }[]>`
      SELECT current_user::text AS role, current_setting('app.centre_id', true) AS "centreId"`
    expect(session?.role).not.toBe('bts_app')
    expect(session?.centreId ?? '').toBe('')
  })

  it('rolls the whole request back when the handler fails', async () => {
    const res = await api().post(centreUrl('jih', PROBE_PATH))
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ statusCode: 400, code: 'VALIDATION_FAILED', message: FAILED_WRITE })

    const sites = await app.get(TenantDb).run(CENTRE_IDS.jih, (tx) => tx.centreSite.findMany())
    expect(sites.map((site) => site.tertiaryColor)).toEqual([null])
  })

  describe('TenantDb.run', () => {
    it('isolates each centre', async () => {
      const tenantDb = app.get(TenantDb)
      const sever = await tenantDb.run(CENTRE_IDS.sever, (tx) => tx.centreSite.findMany())
      const skript = await tenantDb.run(CENTRE_IDS.skript, (tx) => tx.centreSite.findMany())
      expect(sever.map((site) => site.centreId)).toEqual([CENTRE_IDS.sever])
      expect(skript.map((site) => site.centreId)).toEqual([CENTRE_IDS.skript])
    })

    it('refuses to nest inside another transaction (it would switch the centre half-way)', async () => {
      const tenantDb = app.get(TenantDb)
      await expect(
        tenantDb.run(CENTRE_IDS.jih, () => tenantDb.run(CENTRE_IDS.sever, (tx) => tx.centreSite.findMany())),
      ).rejects.toThrow('TenantDb.run cannot be nested in another transaction.')
    })
  })
})
