import { HttpStatus, INestApplication } from '@nestjs/common'
import { Request } from 'express'
import { ClsService } from 'nestjs-cls'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { CENTRE_CONTEXT_SCRIPT_PATH, CENTRE_CONTEXT_TAG } from '../../src/centre/config'
import { ErrorCodeEnum } from '../../src/common/dto/error.dto'
import { AppException } from '../../src/common/exceptions/app.exception'
import { CENTRES_PATH } from '../../src/platform/centres/config'
import { PLATFORM_TAG } from '../../src/platform/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import {
  CentreModuleColumns,
  CentreModuleEnum,
  effectiveCheckInMode,
  MODULE_DEPENDENCIES,
  moduleColumnsOf,
  moduleSetOf,
  violatesRules,
} from '../../src/tenancy/centre-modules'
import { CentreResolver } from '../../src/tenancy/centre-resolver.service'
import { requireModule } from '../../src/tenancy/require-module'
import { createTestApp } from '../create-app'
import { platformAdminToken, platformHost } from '../utils/auth.utils'
import { ALL_MODULES_ON, centreUrl, seedTestCentres, setCentreModules, TEST_BASE_DOMAIN } from '../utils/centre.utils'

const ALL_COLUMNS_ON: CentreModuleColumns = {
  moduleReservations: true,
  modulePasses: true,
  moduleVouchers: true,
  moduleCredit: true,
  moduleOnlinePayments: true,
  moduleStudentStatus: true,
  moduleBenefitCards: true,
  moduleCheckIn: true,
}
const JIH = CENTRE_IDS.jih
const CONTEXT_PATH = `/${CENTRE_CONTEXT_TAG}`
const SEEDED_SLUGS = ['jih', 'sever', 'skript', 'zapad', 'vychod']

describe('A centre module set', () => {
  describe('the pure set', () => {
    it('has eight modules', () => {
      expect(Object.values(CentreModuleEnum)).toEqual([
        'reservations',
        'passes',
        'vouchers',
        'credit',
        'onlinePayments',
        'studentStatus',
        'benefitCards',
        'checkIn',
      ])
    })

    it('maps a row to eight named keys, each from its own column, and back', () => {
      expect(moduleSetOf(ALL_COLUMNS_ON)).toEqual(ALL_MODULES_ON)
      const row = { ...ALL_COLUMNS_ON, id: 'not a module', slug: 'not a module' }
      expect(Object.keys(moduleSetOf(row))).toHaveLength(8)

      for (const column of Object.keys(ALL_COLUMNS_ON) as (keyof CentreModuleColumns)[]) {
        const oneOff = { ...ALL_COLUMNS_ON, [column]: false }
        const set = moduleSetOf(oneOff)
        expect(Object.values(set).filter((on) => !on)).toHaveLength(1)
        expect(moduleColumnsOf(set)).toEqual(oneOff)
      }
    })

    it('names rule 2 and nothing else as a dependency', () => {
      expect(MODULE_DEPENDENCIES).toEqual({ benefitCards: ['reservations', 'checkIn'] })
    })

    it.each([
      ['all on', {}, { core: false, needs: [] }],
      ['Rezervace off, cards off', { reservations: false, benefitCards: false }, { core: false, needs: [] }],
      ['Permanentky off', { passes: false }, { core: false, needs: [] }],
      ['both off', { reservations: false, passes: false, benefitCards: false }, { core: true, needs: [] }],
      ['cards on, Check-in off', { checkIn: false }, { core: false, needs: ['checkIn'] }],
      ['cards on, Rezervace off', { reservations: false }, { core: false, needs: ['reservations'] }],
      [
        'cards on, both off',
        { reservations: false, checkIn: false },
        { core: false, needs: ['reservations', 'checkIn'] },
      ],
      ['cards off, Check-in off', { benefitCards: false, checkIn: false }, { core: false, needs: [] }],
    ])('says what %s breaks', (_name, off, expected) => {
      expect(violatesRules({ ...ALL_MODULES_ON, ...off })).toEqual(expected)
    })

    it('reads a stored check-in mode as off with Check-in off, and as itself with it on', () => {
      expect(effectiveCheckInMode('everyone', { moduleCheckIn: false })).toBe('off')
      expect(effectiveCheckInMode('when_needed', { moduleCheckIn: false })).toBe('off')
      expect(effectiveCheckInMode('everyone', { moduleCheckIn: true })).toBe('everyone')
      expect(effectiveCheckInMode('off', { moduleCheckIn: true })).toBe('off')
    })

    it('refuses an off module with the 404 of a route that is not there, and lets an on one through', () => {
      const set = { ...ALL_MODULES_ON, credit: false }
      expect(() => {
        requireModule(set, CentreModuleEnum.PASSES)
      }).not.toThrow()

      const refusal = (() => {
        try {
          requireModule(set, CentreModuleEnum.CREDIT)
        } catch (error) {
          return error
        }
        return undefined
      })() as AppException
      expect(refusal).toBeInstanceOf(AppException)
      expect(refusal.getStatus()).toBe(HttpStatus.NOT_FOUND)
      expect(refusal.code).toBe(ErrorCodeEnum.MODULE_OFF)
      expect(refusal.message).toBe('This is not available at this centre.')
    })
  })

  describe('on a real app', () => {
    let app: INestApplication
    let db: ExtendedPrismaClient

    beforeAll(async () => {
      app = await createTestApp()
      db = await seedTestCentres(app)
      await seedIdentities(db)
    })

    afterAll(async () => {
      await app.close()
    })

    afterEach(() => setCentreModules(app, db, JIH, ALL_COLUMNS_ON))

    const api = () => request(app.getHttpServer())
    const modulesOf = async (slug: string): Promise<unknown> => {
      const res = await api().get(centreUrl(slug, CONTEXT_PATH)).expect(200)
      return (res.body as { modules: unknown }).modules
    }

    it.each(SEEDED_SLUGS)('has every module on at %s after the migration', async (slug) => {
      await expect(modulesOf(slug)).resolves.toEqual(ALL_MODULES_ON)
    })

    it('has every module on at a new centre made through the platform console', async () => {
      const res = await api()
        .post(`/${PLATFORM_TAG}/${CENTRES_PATH}`)
        .set({ Host: platformHost, ...platformAdminToken() })
        .send({
          name: 'Nové centrum',
          slug: 'nove-moduly',
          customDomain: null,
          addressStreet: 'Testovací 1',
          addressPostalCode: '602 00',
          addressCity: 'Brno',
          firstAdminEmail: 'spravce@nove-moduly.test',
          currency: 'CZK',
          defaultLanguage: 'cs',
          timezone: 'Europe/Prague',
        })
      expect(res.status).toBe(201)
      await expect(modulesOf('nove-moduly')).resolves.toEqual(ALL_MODULES_ON)
    })

    it('says the same in the boot script', async () => {
      await setCentreModules(app, db, JIH, { moduleCredit: false })
      const res = await api()
        .get(centreUrl('jih', `/${CENTRE_CONTEXT_SCRIPT_PATH}`))
        .expect(200)
      expect(res.text).toContain(`"modules":${JSON.stringify({ ...ALL_MODULES_ON, credit: false })}`)
    })

    describe('the CHECKs under a raw write', () => {
      it('refuses Rezervace and Permanentky both off', async () => {
        await expect(
          db.$executeRaw`UPDATE centre SET module_reservations = false, module_passes = false, module_benefit_cards = false WHERE id = ${JIH}::uuid`,
        ).rejects.toThrow(/centre_modules_core/)
      })

      it('refuses Benefit cards on with Check-in off, and with Rezervace off', async () => {
        await expect(db.$executeRaw`UPDATE centre SET module_check_in = false WHERE id = ${JIH}::uuid`).rejects.toThrow(
          /centre_modules_benefit/,
        )
        await expect(
          db.$executeRaw`UPDATE centre SET module_reservations = false WHERE id = ${JIH}::uuid`,
        ).rejects.toThrow(/centre_modules_benefit/)
      })

      it('takes what the rules allow', async () => {
        await db.$executeRaw`UPDATE centre SET module_benefit_cards = false, module_check_in = false, module_reservations = false WHERE id = ${JIH}::uuid`
        const centre = await db.centre.findUniqueOrThrow({ where: { id: JIH } })
        expect(moduleSetOf(centre)).toEqual({
          ...ALL_MODULES_ON,
          benefitCards: false,
          checkIn: false,
          reservations: false,
        })
      })
    })

    describe('CentreResolver', () => {
      const resolve = () =>
        app
          .get(ClsService)
          .run(() => app.get(CentreResolver).resolve({ hostname: `jih.${TEST_BASE_DOMAIN}` } as Request))

      it('brings the flags back with the centre', async () => {
        await setCentreModules(app, db, JIH, { moduleCredit: false })
        await expect(resolve()).resolves.toEqual({
          id: JIH,
          slug: 'jih',
          timezone: 'Europe/Prague',
          currency: 'CZK',
          status: 'active',
          kind: 'standard',
          trialExpiresAt: null,
          webHost: `jih.${TEST_BASE_DOMAIN}`,
          modules: { ...ALL_MODULES_ON, credit: false },
        })
      })

      it('keeps the cached set until the entry goes: a raw write alone is not seen, an invalidation is', async () => {
        await expect(modulesOf('jih')).resolves.toEqual(ALL_MODULES_ON)
        await db.$executeRaw`UPDATE centre SET module_credit = false WHERE id = ${JIH}::uuid`
        await expect(modulesOf('jih')).resolves.toEqual(ALL_MODULES_ON)

        app.get(CentreResolver).invalidateCentre(await db.centre.findUniqueOrThrow({ where: { id: JIH } }))
        await expect(modulesOf('jih')).resolves.toEqual({ ...ALL_MODULES_ON, credit: false })
      })
    })
  })
})
