import { Controller, Get, INestApplication, Module, Query } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import request from 'supertest'

import { Currency, GroupValidityKind } from '../../generated/prisma'
import { seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { Public } from '../../src/auth/authentication/public.decorator'
import { CatalogueScope } from '../../src/catalogue/catalogue-scope'
import { ACTIVITIES_PATH, CATALOGUE_TAG } from '../../src/catalogue/config'
import { defaultValidUntil } from '../../src/pricing/customer-groups/group-validity'
import { isVatRateOf, VAT_RATES_BP } from '../../src/pricing/vat-rates'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { Needs } from '../../src/tenancy/needs.decorator'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'

const PROBE_PATH = '/pricing-probe'

/** Spec-local: the validity rule and the VAT rates as a centre-scoped request sees them (design §2.1, §2.3). */
@Public()
@Needs.core()
@Controller(PROBE_PATH.slice(1))
class PricingProbeController {
  /** `defaultValidUntil` for one rule; absent parameters are null. */
  @Get('valid-until')
  validUntil(
    @Query('kind') kind: GroupValidityKind,
    @Query('grant') grant: string,
    @Query('param') param?: string,
    @Query('expiry') expiry?: string,
  ) {
    const rule = {
      kind,
      untilDate: kind === GroupValidityKind.until_date ? (param ?? null) : null,
      untilMmdd: kind === GroupValidityKind.yearly && param !== undefined ? Number(param) : null,
      months: kind === GroupValidityKind.months && param !== undefined ? Number(param) : null,
    }
    try {
      return { validUntil: defaultValidUntil(rule, grant, expiry ?? null) }
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) }
    }
  }

  @Get('vat')
  vat(@Query('currency') currency: Currency, @Query('rateBp') rateBp: string) {
    return { rates: VAT_RATES_BP[currency], allowed: isVatRateOf(currency, Number(rateBp)) }
  }
}

@Module({ controllers: [PricingProbeController] })
class PricingProbeModule {}

/** Pricing design §2.1, §2.3 and §2.5: the validity rule, the curated VAT rates and the shared configuration lock. */
describe('Pricing foundations', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp({ imports: [PricingProbeModule] })
    const db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
  })

  afterAll(async () => {
    await app.close()
  })

  const probe = async (path: string, query: Record<string, string>) => {
    const res = await request(app.getHttpServer())
      .get(centreUrl('jih', `${PROBE_PATH}/${path}`))
      .query(query)
      .expect(200)
    return res.body as Record<string, unknown>
  }
  const validUntil = (kind: GroupValidityKind, grant: string, extra: Record<string, string> = {}) =>
    probe('valid-until', { kind, grant, ...extra })

  describe('defaultValidUntil (XC-26)', () => {
    it('permanent: no end', async () => {
      expect(await validUntil(GroupValidityKind.permanent, '2026-10-30')).toEqual({ validUntil: null })
    })

    it('until_date: that date', async () => {
      expect(await validUntil(GroupValidityKind.until_date, '2026-10-30', { param: '2027-06-30' })).toEqual({
        validUntil: '2027-06-30',
      })
    })

    it('yearly: the next such day on or after the grant date; 0229 reads as 0228 in a non-leap year', async () => {
      const yearly = (grant: string, mmdd: string) => validUntil(GroupValidityKind.yearly, grant, { param: mmdd })
      expect(await yearly('2026-10-30', '630')).toEqual({ validUntil: '2027-06-30' })
      expect(await yearly('2027-06-30', '630')).toEqual({ validUntil: '2027-06-30' })
      expect(await yearly('2027-07-01', '630')).toEqual({ validUntil: '2028-06-30' })
      expect(await yearly('2026-01-15', '1231')).toEqual({ validUntil: '2026-12-31' })
      expect(await yearly('2026-03-01', '229')).toEqual({ validUntil: '2027-02-28' })
      expect(await yearly('2027-03-01', '229')).toEqual({ validUntil: '2028-02-29' })
    })

    it('months: grant date + N months - 1 day; a grant day clamped to a shorter month ends on its last day', async () => {
      const months = (grant: string, n: string) => validUntil(GroupValidityKind.months, grant, { param: n })
      expect(await months('2026-10-30', '12')).toEqual({ validUntil: '2027-10-29' })
      expect(await months('2026-01-01', '1')).toEqual({ validUntil: '2026-01-31' })
      // A grant day the target month lacks is clamped to its last day, which is the last day (no − 1).
      expect(await months('2026-01-31', '1')).toEqual({ validUntil: '2026-02-28' })
      expect(await months('2028-01-31', '1')).toEqual({ validUntil: '2028-02-29' })
      expect(await months('2026-01-29', '1')).toEqual({ validUntil: '2026-02-28' })
      expect(await months('2026-01-28', '1')).toEqual({ validUntil: '2026-02-27' })
      expect(await months('2026-01-15', '1')).toEqual({ validUntil: '2026-02-14' })
      expect(await months('2026-08-31', '1')).toEqual({ validUntil: '2026-09-30' })
      expect(await months('2027-11-15', '3')).toEqual({ validUntil: '2028-02-14' })
      expect(await months('2026-09-01', '60')).toEqual({ validUntil: '2031-08-31' })
    })

    it('document: the expiry entered at the desk, which it requires', async () => {
      expect(await validUntil(GroupValidityKind.document, '2026-10-30', { expiry: '2027-09-30' })).toEqual({
        validUntil: '2027-09-30',
      })
      expect(await validUntil(GroupValidityKind.document, '2026-10-30')).toEqual({
        error: 'A document validity rule needs its parameter.',
      })
      expect(await validUntil(GroupValidityKind.months, '2026-10-30')).toEqual({
        error: 'A months validity rule needs its parameter.',
      })
    })
  })

  describe('VAT rates (PRC-8)', () => {
    it('offers the curated rates of the centre currency only', async () => {
      expect(await probe('vat', { currency: 'CZK', rateBp: '2100' })).toEqual({ rates: [2100, 1200, 0], allowed: true })
      expect(await probe('vat', { currency: 'CZK', rateBp: '2300' })).toEqual({
        rates: [2100, 1200, 0],
        allowed: false,
      })
      expect(await probe('vat', { currency: 'EUR', rateBp: '500' })).toEqual({
        rates: [2300, 1900, 500, 0],
        allowed: true,
      })
      expect(await probe('vat', { currency: 'EUR', rateBp: '1200' })).toEqual({
        rates: [2300, 1900, 500, 0],
        allowed: false,
      })
    })
  })

  describe('one configuration write lock per centre (ADR-0047)', () => {
    afterEach(() => {
      jest.restoreAllMocks()
    })

    it('a catalogue write holds the advisory lock on config:<centreId> (ConfigScope), the key pricing writes take too', async () => {
      const txHost = app.get<TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>>(TransactionHost)
      const key = `config:${CENTRE_IDS.jih}`
      const held: number[] = []
      const scope = app.get(CatalogueScope)
      const lock = scope.lock.bind(scope)
      jest.spyOn(scope, 'lock').mockImplementation(async () => {
        await lock()
        const [row] = await txHost.tx.$queryRaw<{ held: number }[]>`
          SELECT count(*)::int AS held FROM pg_locks
          WHERE locktype = 'advisory' AND granted AND pid = pg_backend_pid() AND objsubid = 1
            AND classid::bigint = (hashtextextended(${key}, 0) >> 32) & 4294967295
            AND objid::bigint = hashtextextended(${key}, 0) & 4294967295`
        held.push(row?.held ?? 0)
      })
      await request(app.getHttpServer())
        .post(centreUrl('jih', `/${CATALOGUE_TAG}/${ACTIVITIES_PATH}`))
        .set(getAuthHeader('test-centre-admin'))
        .send({ name: 'Florbal', slotMinutes: 60 })
        .expect(201)
      expect(held).toEqual([1])
    })
  })
})
