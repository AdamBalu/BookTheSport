import { Controller, HttpCode, INestApplication, Module, Put } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TEST_IDENTITIES } from '../../prisma/seed/identities.seed'
import { AuditModule } from '../../src/audit/audit.module'
import { AuditService } from '../../src/audit/audit.service'
import { Access } from '../../src/auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { asApp as asAppIn, centreUrl, inCentre as inCentreAs, OwnerTx, seedTestCentres } from '../utils/centre.utils'

const PROBE = 'audit-probe'
const SITE_ID = 'a1b2c3d4-0000-4000-8000-00000000a0d1'
const UPDATED_AT = new Date('2026-10-29T10:00:00.000Z')
const PERMISSION_DENIED = /permission denied/
const RLS_VIOLATION = /row-level security policy/

/** Spec-local: audited changes made inside the real request transaction of a centre-admin route. */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@Controller(PROBE)
class AuditProbeController {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly audit: AuditService,
  ) {}

  @Put('update')
  @HttpCode(204)
  async update(): Promise<void> {
    await this.audit.record(this.txHost.tx, {
      entityType: 'CentreSite',
      entityId: SITE_ID,
      oldValues: { accentColor: '#0F7C6E', fontPairKey: 'manrope', tagline: null, termsUpdatedAt: null },
      newValues: { accentColor: '#D9534F', fontPairKey: 'manrope', tagline: 'Nový', termsUpdatedAt: UPDATED_AT },
    })
  }

  @Put('unchanged')
  @HttpCode(204)
  async unchanged(): Promise<void> {
    await this.audit.record(this.txHost.tx, {
      entityType: 'CentreSite',
      entityId: SITE_ID,
      oldValues: { accentColor: '#0F7C6E' },
      newValues: { accentColor: '#0F7C6E' },
    })
  }

  @Put('create')
  @HttpCode(204)
  async create(): Promise<void> {
    await this.audit.record(this.txHost.tx, {
      entityType: 'CentrePhoto',
      entityId: '7',
      oldValues: null,
      newValues: { documentId: 'd0c00000-0000-4000-8000-000000000011', sortOrder: 0 },
    })
  }

  @Put('rolled-back')
  @HttpCode(204)
  async rolledBack(): Promise<void> {
    await this.create()
    throw new Error('The change failed after it was audited.')
  }
}

@Module({ imports: [AuditModule], controllers: [AuditProbeController] })
class AuditProbeModule {}

describe('AuditService and audit_log_entry', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let adminAccountId: string

  beforeAll(async () => {
    app = await createTestApp({ imports: [AuditProbeModule] })
    db = await seedTestCentres(app)
    await seedIdentities(db)
    const account = await db.userAccount.findUniqueOrThrow({
      where: { keycloakSubject: TEST_IDENTITIES['test-centre-admin'].subject },
      select: { id: true },
    })
    adminAccountId = account.id
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    await inCentre(CENTRE_IDS.jih, (tx) => tx.auditLogEntry.deleteMany())
  })

  const api = () => request(app.getHttpServer())
  const probe = (path: string) =>
    api()
      .put(centreUrl('jih', `/${PROBE}/${path}`))
      .set(getAuthHeader('test-centre-admin'))

  const inCentre = <T>(centreId: string, fn: (tx: OwnerTx) => Promise<T>) => inCentreAs(db, centreId, fn)
  const asApp = <T>(centreId: string | null, fn: (tx: OwnerTx) => Promise<T>) => asAppIn(db, centreId, fn)

  const entries = () =>
    inCentre(CENTRE_IDS.jih, (tx) =>
      tx.auditLogEntry.findMany({
        orderBy: { id: 'asc' },
        select: {
          centreId: true,
          actorAccountId: true,
          actorKind: true,
          entityType: true,
          entityId: true,
          oldValues: true,
          newValues: true,
        },
      }),
    )

  describe('AuditService.record', () => {
    it('records only the changed fields, with the staff actor and the centre, as JSON', async () => {
      await probe('update').expect(204)
      expect(await entries()).toEqual([
        {
          centreId: CENTRE_IDS.jih,
          actorAccountId: adminAccountId,
          actorKind: 'staff',
          entityType: 'CentreSite',
          entityId: SITE_ID,
          oldValues: { accentColor: '#0F7C6E', tagline: null, termsUpdatedAt: null },
          newValues: { accentColor: '#D9534F', tagline: 'Nový', termsUpdatedAt: '2026-10-29T10:00:00.000Z' },
        },
      ])
    })

    it('writes nothing for an update that changes nothing', async () => {
      await probe('unchanged').expect(204)
      expect(await entries()).toEqual([])
    })

    it('records a creation with null old values', async () => {
      await probe('create').expect(204)
      expect(await entries()).toEqual([
        {
          centreId: CENTRE_IDS.jih,
          actorAccountId: adminAccountId,
          actorKind: 'staff',
          entityType: 'CentrePhoto',
          entityId: '7',
          oldValues: null,
          newValues: { documentId: 'd0c00000-0000-4000-8000-000000000011', sortOrder: 0 },
        },
      ])
    })

    it('is atomic with the change: a failing request leaves no entry', async () => {
      await probe('rolled-back').expect(500)
      expect(await entries()).toEqual([])
    })
  })

  describe('append-only for bts_app', () => {
    const insertAsApp = (centreId: string | null) =>
      asApp(
        centreId,
        (tx) => tx.$executeRaw`
          INSERT INTO audit_log_entry (centre_id, actor_kind, entity_type, entity_id, updated_at)
          VALUES (${centreId}::uuid, 'staff', 'CentreSite', ${SITE_ID}, now())`,
      )

    it('bts_app may read and append audit_log_entry, never update or delete it', async () => {
      const [privileges] = await db.$queryRaw<{ sel: boolean; ins: boolean; upd: boolean; del: boolean }[]>`
        SELECT has_table_privilege('bts_app', 'audit_log_entry', 'SELECT') AS sel,
               has_table_privilege('bts_app', 'audit_log_entry', 'INSERT') AS ins,
               has_table_privilege('bts_app', 'audit_log_entry', 'UPDATE') AS upd,
               has_table_privilege('bts_app', 'audit_log_entry', 'DELETE') AS del`
      expect(privileges).toEqual({ sel: true, ins: true, upd: false, del: false })
      await insertAsApp(CENTRE_IDS.jih)
      await expect(
        asApp(CENTRE_IDS.jih, (tx) => tx.$executeRaw`UPDATE audit_log_entry SET entity_id = 'rewritten'`),
      ).rejects.toThrow(PERMISSION_DENIED)
      await expect(asApp(CENTRE_IDS.jih, (tx) => tx.$executeRaw`DELETE FROM audit_log_entry`)).rejects.toThrow(
        PERMISSION_DENIED,
      )
      expect(await entries()).toHaveLength(1)
    })

    it('bts_app can neither insert nor see a platform entry (null centre)', async () => {
      await expect(insertAsApp(null)).rejects.toThrow(RLS_VIOLATION)
      await db.$executeRaw`
        INSERT INTO audit_log_entry (centre_id, actor_kind, entity_type, entity_id, updated_at)
        VALUES (NULL, 'platform_admin', 'Centre', ${CENTRE_IDS.jih}, now())`
      const visible = await asApp(
        CENTRE_IDS.jih,
        (tx) => tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log_entry WHERE centre_id IS NULL`,
      )
      expect(visible).toEqual([{ n: 0 }])
      await db.$executeRaw`DELETE FROM audit_log_entry WHERE centre_id IS NULL`
    })

    it("keeps the entry when the actor's account is deleted (GDPR): the actor becomes null", async () => {
      const account = await db.userAccount.create({
        data: { keycloakSubject: 'audit-erased-subject', email: 'erased@example.com' },
        select: { id: true },
      })
      await inCentre(CENTRE_IDS.jih, (tx) =>
        tx.auditLogEntry.create({
          data: {
            centreId: CENTRE_IDS.jih,
            actorAccountId: account.id,
            actorKind: 'staff',
            entityType: 'CentreSite',
            entityId: SITE_ID,
          },
        }),
      )
      await db.userAccount.delete({ where: { id: account.id } })
      expect(await entries()).toEqual([expect.objectContaining({ actorAccountId: null, entityId: SITE_ID })])
    })
  })
})
