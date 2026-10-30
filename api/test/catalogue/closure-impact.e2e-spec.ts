import { Controller, Get, INestApplication, Inject, Module } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import request from 'supertest'

import { Public } from '../../src/auth/authentication/public.decorator'
import {
  CLOSURE_IMPACT,
  ClosureImpact,
  ClosureWindow,
  SavedClosure,
} from '../../src/catalogue/closures/closure-impact.port'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'

const PROBE_PATH = '/closure-impact-probe'
const WINDOW: ClosureWindow = {
  resourceId: '00000000-0000-4000-8000-0000000000aa',
  startsAt: new Date('2030-01-01T10:00:00.000Z'),
  endsAt: new Date('2030-01-01T12:00:00.000Z'),
}
const SAVED: SavedClosure = { ...WINDOW, closureId: 'closure-1', reasonKind: 'repair', reason: 'Oprava' }

/** Spec-local: calls the port the way the closure service will, inside the request's tenant transaction. */
@Public()
@Controller(PROBE_PATH.slice(1))
class ClosureImpactProbeController {
  constructor(
    @Inject(CLOSURE_IMPACT) private readonly impact: ClosureImpact,
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
  ) {}

  @Get()
  async probe() {
    const tx = this.txHost.tx
    const counted = await this.impact.countAffected(tx, WINDOW)
    const saved = await this.impact.closureSaved(tx, SAVED, null)
    await this.impact.closureRemoved(tx, 'closure-1')
    return { counted, saved }
  }
}

@Module({ controllers: [ClosureImpactProbeController] })
class ClosureImpactProbeModule {}

/** Resources-opening-hours design §6 (ADR-0038 draft): the RES-7 port, its default binding and the test override. */
describe('CLOSURE_IMPACT port', () => {
  const probe = (app: INestApplication) => request(app.getHttpServer()).get(centreUrl('jih', PROBE_PATH)).expect(200)

  it('is bound to the no-bookings default: nothing is affected, nothing is written', async () => {
    const app = await createTestApp({ imports: [ClosureImpactProbeModule] })
    try {
      await seedTestCentres(app)
      expect((await probe(app)).body).toEqual({ counted: 0, saved: 0 })
    } finally {
      await app.close()
    }
  })

  it('is replaced by createTestApp providers, and the fake runs in the request transaction', async () => {
    const calls: unknown[] = []
    const fake: ClosureImpact = {
      async countAffected(tx, window) {
        const [session] = await tx.$queryRaw<{ role: string }[]>`SELECT current_user::text AS role`
        calls.push({ countAffected: window, role: session?.role })
        return 7
      },
      countAffectedMany(_tx, windows) {
        calls.push({ countAffectedMany: windows })
        return Promise.resolve(windows.map(() => 7))
      },
      closureSaved(_tx, closure, previous) {
        calls.push({ closureSaved: closure, previous })
        return Promise.resolve(2)
      },
      closureRemoved(_tx, closureId) {
        calls.push({ closureRemoved: closureId })
        return Promise.resolve()
      },
    }
    const app = await createTestApp({
      imports: [ClosureImpactProbeModule],
      providers: [{ provide: CLOSURE_IMPACT, useValue: fake }],
    })
    try {
      await seedTestCentres(app)
      expect((await probe(app)).body).toEqual({ counted: 7, saved: 2 })
      expect(calls).toEqual([
        { countAffected: WINDOW, role: 'bts_app' },
        { closureSaved: SAVED, previous: null },
        { closureRemoved: 'closure-1' },
      ])
    } finally {
      await app.close()
    }
  })
})
