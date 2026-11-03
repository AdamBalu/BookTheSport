import { INestApplication, INestApplicationContext } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { ActorKind, PassUseKind } from '../../generated/prisma'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { BOOKINGS_PATH, PASS_PATH, RECEPTION_PATH } from '../../src/booking/config'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { IMPORT_COVERAGE } from '../../src/import/coverage'
import { VerifyLine } from '../../src/import/report/sheets'
import { RECEPTION_PAYMENTS_PATH } from '../../src/payments/config'
import { CENTRES_PATH, MODULES_PATH } from '../../src/platform/centres/config'
import { PLATFORM_TAG } from '../../src/platform/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import {
  CHECK_PATH,
  CODES_PATH,
  CUSTOMER_PARAM,
  DRAW_PATH,
  RECEPTION_CUSTOMER_HOLDINGS_PATH,
  RECEPTION_PASSES_PATH,
} from '../../src/products/config'
import { ProductsPersonalData } from '../../src/products/data/products-personal-data'
import { ProductsProfileMerge } from '../../src/products/merge/products-profile-merge'
import { plainVoucherCodeHash } from '../../src/products/vouchers/voucher-code'
import { postLedger } from '../../src/sales/ledger/posting'
import { createTestApp } from '../create-app'
import { completeCompany } from '../payments/product-desk-fixtures'
import { getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { changeManifest, stagedRows } from '../utils/import.utils'
import {
  bookingOf,
  bookingsCsv,
  commitHarness,
  csv,
  customersCsv,
  FreshCentre,
  freshCentre,
  profileOf,
  reviewedByAdmin,
  writesOf,
} from '../utils/import-commit.utils'
import { eraseProfile, mergeProfiles } from '../utils/import-erasure.utils'
import { testVoucherCodeHash } from '../utils/voucher.utils'

const ACTIVITIES = csv(
  'id,name,sort_order,slot_minutes,min_minutes,max_minutes,offered_minutes,horizon_days,pay_later_allowed',
  'SQ,Squash,1,30,30,120,30;60,14,false',
  'SA,Sauna,2,60,60,120,60,14,false',
)
const RESOURCES = csv('id,name,activity_id,sort_order,surface,indoor,floodlights', 'K4,Kurt 4,SQ,1,carpet,true,false')
const GROUPS = csv('id,name,sort_order,join_rule,validity_kind', 'G-M,Roční členové,1,membership,permanent')
const PRODUCT_HEADER =
  'id,kind,name,price,vat_bp,validity_months,period_months,group_id,activity_id,uses,minutes_per_use'
const PRODUCTS = csv(
  PRODUCT_HEADER,
  'P-PASS,pass,Deset vstupů,2250.00,2100,12,,,SQ,10,60',
  'P-PASS,pass,Deset vstupů,2250.00,2100,12,,,SA,10,',
  'P-CLEN,membership,Členství na rok,1500.00,2100,,12,G-M,,,',
  'P-V,gift_voucher,Poukaz,1000.00,0,,,,,,',
)
const CUSTOMERS = customersCsv(
  { id: 'K', first_name: 'Jana', last_name: 'Modelová', email: 'jana.modelova@example.com' },
  { id: 'L', first_name: 'Eva', last_name: 'Vzorová', email: 'eva.vzorova@example.com' },
)
const CONFIG = {
  activities: ACTIVITIES,
  resources: RESOURCES,
  customer_groups: GROUPS,
  products: PRODUCTS,
  customers: CUSTOMERS,
}
const PASS_HEADER =
  'id,product_id,customer_id,activity_id,valid_from,valid_until,uses_total,uses_remaining,minutes_per_use,value_per_use'
const VOUCHER_HEADER = 'id,product_id,code,face_value,remaining_value,valid_until'
const MEMBERSHIP_HEADER = 'id,product_id,customer_id,valid_from,valid_until'
const passes = (...rows: readonly string[]): string => csv(PASS_HEADER, ...rows)
const vouchers = (...rows: readonly string[]): string => csv(VOUCHER_HEADER, ...rows)
/** 8 of 10 uses left on Squash at 225 Kč: 1 800 Kč of value. */
const SQUASH_PASS = 'PS,P-PASS,K,SQ,2029-10-01,2031-09-30,10,8,60,225.00'
const VOUCHER = 'V1,P-V,Fake-Stary-kod-1234,1000.00,600.00,2031-12-31'
const VALUE_OF_PASS = 180_000
const VALUE_OF_VOUCHER = 60_000
const AT_THE_DESK = '2030-03-24T08:00:00.000Z'
const differing = (lines: readonly VerifyLine[]) => lines.filter((line) => line.difference !== 0)

/** Passes design §9.5, data migration design §3.3, §5.3, §7.2, §7.6, §7.7, §8.4: what a centre's customers hold moves, and works. */
describe('Commit: products, discount codes, passes, memberships, vouchers', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  const server = () => app.getHttpServer() as Parameters<typeof request>[0]
  const staff = () => getAuthHeader('test-centre-admin')
  const onCentre = <T>(centre: { id: string }, fn: (tx: OwnerTx) => Promise<T>): Promise<T> =>
    inCentre(db, centre.id, fn)

  const folder = (files: Readonly<Record<string, string>>): string => {
    const dir = harness.folder({ ...CONFIG, ...files })
    changeManifest(dir, { controlTotals: {} })
    return dir
  }

  const load = async (files: Readonly<Record<string, string>>, centre?: FreshCentre) => {
    const target = centre ?? (await freshCentre(db))
    const commit = await harness.commitFolder(target, folder(files))
    return { centre: target, ...commit }
  }

  /** Stage and check alone: what the report says of a row. */
  const checked = async (centre: FreshCentre, files: Readonly<Record<string, string>>) => {
    const { batchId, report } = await harness.prepare(centre, folder(files))
    const rows = await stagedRows(db, centre.id, batchId)
    const codesOf = (file: string, id: string): string[] =>
      (rows.find((row) => row.file === file && row.external_id === id)?.problems ?? []).map(({ code }) => code)
    const planOf = (file: string, id: string) => rows.find((row) => row.file === file && row.external_id === id)?.plan
    return { batchId, report, codesOf, planOf }
  }

  const targetOf = (centre: FreshCentre, entityType: 'pass' | 'gift_voucher' | 'membership', externalId: string) =>
    onCentre(centre, async (tx) => {
      const ref = await tx.externalRef.findFirstOrThrow({ where: { centreId: centre.id, entityType, externalId } })
      return ref.entityId
    })

  /** Everything of a pass: its allowances with what is left, and what its account holds. */
  const passOf = async (centre: FreshCentre, externalId = 'PS') => {
    const id = await targetOf(centre, 'pass', externalId)
    return onCentre(centre, async (tx) => {
      const pass = await tx.pass.findUniqueOrThrow({
        where: { id },
        include: { allowances: { include: { uses: { orderBy: { id: 'asc' } } }, orderBy: { id: 'asc' } } },
      })
      const entries = await tx.ledgerEntry.findMany({
        where: { account: { kind: 'pass', passId: id } },
        select: { amountMinor: true, transaction: { select: { kind: true, actorKind: true } } },
        orderBy: { id: 'asc' },
      })
      return {
        pass,
        heldMinor: entries.reduce((sum, { amountMinor }) => sum - Number(amountMinor), 0),
        entries,
        remaining: pass.allowances.map(({ usesGranted, uses }) =>
          uses.reduce((sum, { delta }) => sum + delta, usesGranted),
        ),
      }
    })
  }

  const voucherOf = async (centre: FreshCentre, externalId = 'V1') => {
    const id = await targetOf(centre, 'gift_voucher', externalId)
    return onCentre(centre, async (tx) => {
      const voucher = await tx.giftVoucher.findUniqueOrThrow({ where: { id } })
      const entries = await tx.ledgerEntry.findMany({
        where: { account: { kind: 'gift_voucher', giftVoucherId: id } },
        select: { amountMinor: true, transaction: { select: { kind: true, actorKind: true } } },
        orderBy: { id: 'asc' },
      })
      return {
        voucher,
        heldMinor: entries.reduce((sum, { amountMinor }) => sum - Number(amountMinor), 0),
        entries,
      }
    })
  }

  const equityOf = (centre: FreshCentre) =>
    onCentre(centre, async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: centre.id, account: { kind: 'migration_equity' } },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })

  /** What a centre does before its doors open, and the money paths a desk needs. */
  const open = async (centre: FreshCentre) => {
    await reviewedByAdmin(db, centre.id)
    await completeCompany(db, centre.id)
    await db.centre.update({ where: { id: centre.id }, data: { status: 'active' } })
    freezeDate(AT_THE_DESK)
  }

  /** A real draw at the desk: the activity isn't bookable, so nothing but this route takes a use from it. */
  const drawAtDesk = async (centre: FreshCentre, allowanceId: string, passId: string, uses = 1) => {
    await onCentre(centre, (tx) =>
      tx.passAllowance
        .findUniqueOrThrow({ where: { id: allowanceId }, select: { activityId: true } })
        .then(({ activityId }) => tx.activity.update({ where: { id: activityId }, data: { bookable: false } })),
    )
    return request(server())
      .post(centreUrl(centre.slug, `/${RECEPTION_PASSES_PATH}/${passId}/${DRAW_PATH}`))
      .set(staff())
      .send({ allowanceId, uses, clientRequestId: randomUUID() })
  }

  beforeAll(async () => {
    app = await createTestApp({ imports: [ImportCliModule] })
    db = await seedTestCentres(app)
    await seedIdentities(db)
    harness = commitHarness(app as INestApplicationContext, db)
  }, 180_000)

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    harness.cleanup()
    await app.close()
  })

  it('every table of these files has a coverage row with no `until`', () => {
    const rows = IMPORT_COVERAGE.filter(({ file }) =>
      ['products', 'discount_codes', 'passes', 'memberships', 'gift_vouchers'].includes(file ?? ''),
    )
    expect(rows.map(({ table }) => table).sort()).toEqual([
      'pricing_discount_rule',
      'product',
      'product_discount_code',
      'product_gift_voucher',
      'product_membership',
      'product_pass',
      'product_pass_allowance',
      'product_pass_item',
      'product_pass_use',
    ])
    expect(rows.filter(({ until }) => until !== null)).toEqual([])
    expect(IMPORT_COVERAGE.find(({ table }) => table === 'ledger_entry')?.alsoFiles).toEqual(
      expect.arrayContaining(['gift_vouchers', 'passes']),
    )
  })

  describe('products', () => {
    it('each kind with its own columns, archived; a pass with a service per row; a re-run writes nothing', async () => {
      const { centre, result } = await load({})
      const rows = await onCentre(centre, (tx) =>
        tx.product.findMany({
          where: { centreId: centre.id },
          include: {
            items: { orderBy: { uses: 'asc' }, include: { activity: { select: { name: true, minMinutes: true } } } },
          },
          orderBy: { name: 'asc' },
        }),
      )
      expect(result.steps.find(({ file }) => file === 'products')).toMatchObject({ inserted: 5, refs: 3 })
      expect(
        rows.map(({ name, kind, status, priceMinor, vatRateBp }) => [name, kind, status, priceMinor, vatRateBp]),
      ).toEqual([
        ['Deset vstupů', 'pass', 'archived', 225_000, 2100],
        ['Poukaz', 'gift_voucher', 'archived', 100_000, 0],
        ['Členství na rok', 'membership', 'archived', 150_000, 2100],
      ])
      const [pass, voucher, membership] = rows
      expect(membership).toMatchObject({ periodMonths: 12, items: [], validityMonths: null })
      expect(membership?.grantsGroupId).toEqual(expect.any(String))
      expect(voucher).toMatchObject({ voucherValueMinor: 100_000, items: [] })
      expect(pass?.validityMonths).toBe(12)
      expect(
        pass?.items.map(({ activity, uses, minutesPerUse }) => [activity.name, uses, minutesPerUse]).sort(),
      ).toEqual([
        ['Sauna', 10, 60],
        ['Squash', 10, 60],
      ])
      const again = await load({}, centre)
      expect(writesOf(again.result)).toBe(0)
    }, 180_000)

    it('adopts a live product of the same kind and name; a changed row is the admin’s', async () => {
      const centre = await freshCentre(db)
      const live = await onCentre(centre, (tx) =>
        tx.product.create({
          data: {
            centreId: centre.id,
            kind: 'gift_voucher',
            name: 'Poukaz',
            priceMinor: 50_000,
            vatRateBp: 0,
            voucherValueMinor: 50_000,
          },
        }),
      )
      await load({}, centre)
      expect(
        (await onCentre(centre, (tx) => tx.product.findUniqueOrThrow({ where: { id: live.id } }))).priceMinor,
      ).toBe(50_000)
      const ref = await onCentre(centre, (tx) =>
        tx.externalRef.findFirstOrThrow({ where: { centreId: centre.id, entityType: 'product', externalId: 'P-V' } }),
      )
      expect(ref.entityId).toBe(live.id)
      const changed = await checked(centre, {
        products: PRODUCTS.replace('P-V,gift_voucher,Poukaz,1000.00', 'P-V,gift_voucher,Poukaz,900.00'),
      })
      expect(changed.codesOf('products', 'P-V')).toEqual(['CONFIG_OURS_WINS'])
      expect(changed.planOf('products', 'P-V')).toBe('unchanged')
    }, 180_000)

    it.each([
      ['no price above 0', 'X,pass,Nula,0.00,2100,,,,SQ,1,60', 'price'],
      ['a validity no product takes', 'X,pass,Divná,10.00,2100,5,,,SQ,1,60', 'validity_months'],
      ['a pass with no service', 'X,pass,Prázdná,10.00,2100,12,,,,,', 'activity_id'],
      ['a membership with no period', 'X,membership,Bez období,10.00,2100,,,G-M,,,', 'period_months'],
      ['a membership with a validity', 'X,membership,S platností,10.00,2100,12,12,G-M,,,', 'validity_months'],
      ['a voucher with VAT', 'X,gift_voucher,S DPH,10.00,2100,,,,,,', 'vat_bp'],
      ['a voucher with a service', 'X,gift_voucher,Se sportem,10.00,0,,,,SQ,1,', 'activity_id'],
    ])(
      'blocks %s at check, by column',
      async (_name, row, column) => {
        const { batchId, report } = await harness.prepare(
          await freshCentre(db),
          folder({ products: csv(PRODUCT_HEADER, row) }),
        )
        expect(report.blockerCount).toBeGreaterThan(0)
        const centreId = (await db.importBatch.findUniqueOrThrow({ where: { id: batchId } })).centreId
        const staged = (await stagedRows(db, centreId, batchId)).find((candidate) => candidate.file === 'products')
        expect(staged?.problems).toEqual([
          expect.objectContaining({ code: 'CONFIG_INVALID', column, severity: 'blocker' }),
        ])
      },
      120_000,
    )

    it('a membership whose group has another way in, and rows of one id that disagree', async () => {
      const centre = await freshCentre(db)
      const { codesOf } = await checked(centre, {
        customer_groups: csv('id,name,sort_order,join_rule,validity_kind', 'G-M,Klub,1,manual,permanent'),
        products: csv(
          PRODUCT_HEADER,
          'P-CLEN,membership,Členství,1500.00,2100,,12,G-M,,,',
          'P-TWO,pass,Dvě ceny,10.00,2100,,,,SQ,1,60',
          'P-TWO,pass,Dvě ceny,20.00,2100,,,,SA,1,60',
        ),
      })
      expect(codesOf('products', 'P-CLEN')).toEqual(['CONFIG_INVALID'])
      expect(codesOf('products', 'P-TWO')).toEqual(['ID_REPEATED'])
    }, 120_000)
  })

  describe('discount codes', () => {
    const CODES = 'id,code,percent_bp,amount,activity_id,valid_from,valid_to,uses_remaining,uses_per_customer'

    it('a rule and its code as they were, the uses left as its limit, and a short one warned', async () => {
      const centre = await freshCentre(db)
      const files = {
        discount_codes: csv(
          CODES,
          'D1,stary-kod-jaro-2030,1000,,,2030-03-01,2030-05-31,40,2',
          'D2,KLUB,,50.00,SQ,,,0,',
        ),
      }
      const { codesOf } = await checked(centre, files)
      expect(codesOf('discount_codes', 'D1')).toEqual([])
      expect(codesOf('discount_codes', 'D2')).toEqual(['DISCOUNT_CODE_SHORT'])
      await load(files, centre)
      const rows = await onCentre(centre, (tx) =>
        tx.discountCode.findMany({
          where: { centreId: centre.id },
          include: { discountRule: true },
          orderBy: { code: 'asc' },
        }),
      )
      expect(
        rows.map((row) => [
          row.code,
          row.maxUses,
          row.maxUsesPerCustomer,
          row.discountRule.kind,
          row.discountRule.value,
        ]),
      ).toEqual([
        ['KLUB', 0, null, 'amount', 5_000],
        ['stary-kod-jaro-2030', 40, 2, 'percent', 1_000],
      ])
      expect(rows[0]?.discountRule.activityId).toEqual(expect.any(String))
      expect(rows[1]?.discountRule.activityId).toBeNull()
      expect(rows.every((row) => row.archivedAt === null)).toBe(true)
      expect(writesOf((await load(files, centre)).result)).toBe(0)
    }, 180_000)

    it('a code twice, one live, and one with neither or both discounts', async () => {
      const centre = await freshCentre(db)
      await load({ discount_codes: csv(CODES, 'D1,STARY-KOD-JARO-2030,1000,,,,,40,') }, centre)
      const { codesOf, planOf, report } = await checked(centre, {
        discount_codes: csv(
          CODES,
          'D2,stary-kod-jaro-2030,500,,,,,10,',
          'D3,DRUHY-KOD-2030-A,500,,,,,10,',
          'D4,druhy-kod-2030-a,500,,,,,10,',
          'D5,ZADNA-SLEVA-2030,,,,,,10,',
          'D6,OBE-SLEVY-2030-A,500,5.00,,,,10,',
        ),
      })
      expect(planOf('discount_codes', 'D2')).toBe('adopt')
      expect(planOf('discount_codes', 'D3')).toBe('create')
      expect(planOf('discount_codes', 'D4')).toBe('skip')
      expect(codesOf('discount_codes', 'D5')).toEqual(['CONFIG_INVALID'])
      expect(codesOf('discount_codes', 'D6')).toEqual(['CONFIG_INVALID'])
      expect(report.blockerCount).toBe(0)
    }, 180_000)
  })

  describe('passes', () => {
    it('with a value: an allowance, the opening use, and remaining × value from migration_equity', async () => {
      const { centre, batchId } = await load({ passes: passes(SQUASH_PASS) })
      const { pass, heldMinor, entries, remaining } = await passOf(centre)
      expect(remaining).toEqual([8])
      expect(heldMinor).toBe(VALUE_OF_PASS)
      expect(entries).toEqual([
        { amountMinor: expect.anything(), transaction: { kind: 'opening_balance', actorKind: ActorKind.import } },
      ])
      expect(pass.orderLineId).toBeNull()
      expect(pass.allowances).toEqual([
        expect.objectContaining({
          usesGranted: 10,
          minutesPerUse: 60,
          valuePerUseMinor: 22_500,
          uses: [
            expect.objectContaining({
              kind: PassUseKind.opening_balance,
              delta: -2,
              actorKind: ActorKind.import,
              bookingId: null,
            }),
          ],
        }),
      ])
      expect(await equityOf(centre)).toBe(VALUE_OF_PASS)
      expect(differing((await harness.verify(batchId)).lines)).toEqual([])
    }, 180_000)

    it('without a value: no account; with no total: granted is what remains, and no use; empty minutes take the activity’s', async () => {
      const { centre, batchId } = await load({ passes: passes('PS,P-PASS,K,SA,2029-10-01,,,5,,') })
      const { pass, heldMinor, entries, remaining } = await passOf(centre)
      expect(remaining).toEqual([5])
      expect(heldMinor).toBe(0)
      expect(entries).toEqual([])
      expect(pass.allowances).toEqual([
        expect.objectContaining({ usesGranted: 5, minutesPerUse: 60, valuePerUseMinor: 0, uses: [] }),
      ])
      expect(await equityOf(centre)).toBe(0)
      expect(differing((await harness.verify(batchId)).lines)).toEqual([])
    }, 180_000)

    it('over two activities: one pass, one account, the value of both rows; a re-run writes nothing', async () => {
      const files = {
        passes: passes(
          'PS,P-PASS,K,SQ,2029-10-01,2031-09-30,10,4,60,100.00',
          'PS,P-PASS,K,SA,2029-10-01,2031-09-30,10,2,60,50.00',
        ),
      }
      const { centre } = await load(files)
      const { remaining, heldMinor } = await passOf(centre)
      expect(remaining.sort()).toEqual([2, 4])
      expect(heldMinor).toBe(50_000)
      await onCentre(centre, async (tx) => {
        expect(await tx.pass.count({ where: { centreId: centre.id } })).toBe(1)
      })
      expect(writesOf((await load(files, centre)).result)).toBe(0)
      expect(await equityOf(centre)).toBe(50_000)
    }, 180_000)

    it('a used pass with no remaining uses opens nothing', async () => {
      const { centre, batchId } = await load({ passes: passes('PS,P-PASS,K,SQ,2029-10-01,2031-09-30,10,0,60,100.00') })
      const { remaining, heldMinor } = await passOf(centre)
      expect(remaining).toEqual([0])
      expect(heldMinor).toBe(0)
      expect(differing((await harness.verify(batchId)).lines)).toEqual([])
    }, 180_000)

    it('one id on two rows that disagree, one activity twice, and a pass on another kind of product', async () => {
      const { codesOf, report } = await checked(await freshCentre(db), {
        passes: passes(
          'A,P-PASS,K,SQ,2029-10-01,,10,4,60,',
          'A,P-PASS,L,SA,2029-10-01,,10,4,60,',
          'B,P-PASS,K,SQ,2029-10-01,,10,4,60,',
          'B,P-PASS,K,SQ,2029-10-01,,10,4,60,',
          'C,P-CLEN,K,SQ,2029-10-01,,10,4,60,',
          'D,P-PASS,K,SQ,2031-10-01,2029-10-01,10,4,60,',
        ),
      })
      expect(codesOf('passes', 'A')).toEqual(['ID_REPEATED'])
      expect(codesOf('passes', 'B')).toEqual(['ID_REPEATED'])
      expect(codesOf('passes', 'C')).toEqual(['HOLDING_PRODUCT_KIND'])
      expect(codesOf('passes', 'D')).toEqual(['CONFIG_INVALID'])
      expect(report.blockerCount).toBeGreaterThan(0)
    }, 120_000)
  })

  describe('the pass delta: design §5.3', () => {
    it('while only opening entries: a use and an entry for the difference, down and up; the same again posts nothing', async () => {
      const { centre } = await load({ passes: passes(SQUASH_PASS) })

      const down = await load({ passes: passes('PS,P-PASS,K,SQ,2029-10-01,2031-09-30,10,6,60,225.00') }, centre)
      expect(down.result.steps.find(({ file }) => file === 'passes')).toMatchObject({ inserted: 2, refs: 1 })
      let state = await passOf(centre)
      expect(state.remaining).toEqual([6])
      expect(state.heldMinor).toBe(135_000)
      expect(state.pass.allowances[0]?.uses.map(({ kind, delta }) => [kind, delta])).toEqual([
        ['opening_balance', -2],
        ['opening_balance', -2],
      ])
      expect(state.entries.map(({ transaction }) => transaction.kind)).toEqual(['opening_balance', 'opening_balance'])
      expect(await equityOf(centre)).toBe(135_000)
      expect(differing((await harness.verify(down.batchId)).lines)).toEqual([])

      const up = await load({ passes: passes('PS,P-PASS,K,SQ,2029-10-01,2031-09-30,10,9,60,225.00') }, centre)
      state = await passOf(centre)
      expect(state.remaining).toEqual([9])
      expect(state.heldMinor).toBe(202_500)
      expect(differing((await harness.verify(up.batchId)).lines)).toEqual([])

      const same = await load({ passes: passes('PS,P-PASS,K,SQ,2029-10-01,2031-09-30,10,9,60,225.00') }, centre)
      expect(writesOf(same.result)).toBe(0)
    }, 300_000)

    it('another end date or length moves no figure, and blocks nothing even after a use', async () => {
      const { centre } = await load({ passes: passes(SQUASH_PASS) })
      const { pass } = await passOf(centre)
      const allowance = pass.allowances[0]
      await onCentre(centre, (tx) =>
        tx.passUse.create({
          data: {
            centreId: centre.id,
            allowanceId: allowance?.id ?? '',
            actorKind: ActorKind.staff,
            kind: PassUseKind.desk_visit,
            delta: -1,
          },
        }),
      )
      const { result, batchId } = await load(
        { passes: passes('PS,P-PASS,K,SQ,2029-10-01,2032-01-31,10,8,30,225.00') },
        centre,
      )
      expect(result.steps.find(({ file }) => file === 'passes')).toMatchObject({ inserted: 0, updated: 2 })
      const after = await passOf(centre)
      expect(after.remaining).toEqual([7])
      expect(after.heldMinor).toBe(VALUE_OF_PASS)
      expect(after.pass.allowances[0]?.minutesPerUse).toBe(30)
      expect(differing((await harness.verify(batchId)).lines)).toEqual([])
    }, 300_000)

    it('refused once a use stands on it, or an entry; what the figure compares is what the opening wrote', async () => {
      const { centre } = await load({ passes: passes(SQUASH_PASS) })
      const { pass } = await passOf(centre)
      const allowance = pass.allowances[0]
      await onCentre(centre, (tx) =>
        tx.passUse.create({
          data: {
            centreId: centre.id,
            allowanceId: allowance?.id ?? '',
            actorKind: ActorKind.staff,
            kind: PassUseKind.desk_visit,
            delta: -1,
          },
        }),
      )
      const refused = await checked(centre, { passes: passes('PS,P-PASS,K,SQ,2029-10-01,2031-09-30,10,7,60,225.00') })
      expect(refused.codesOf('passes', 'PS')).toEqual(['MONEY_CHANGED_AFTER_LOAD'])
      expect(refused.planOf('passes', 'PS')).toBeNull()
      const value = await checked(centre, { passes: passes('PS,P-PASS,K,SQ,2029-10-01,2031-09-30,10,8,60,200.00') })
      expect(value.codesOf('passes', 'PS')).toEqual(['MONEY_CHANGED_AFTER_LOAD'])
    }, 300_000)

    it('whose it is, which product, and which activities can’t follow, used or not', async () => {
      const { centre } = await load({ passes: passes(SQUASH_PASS) })
      const refusedBy = async (row: string, ...more: string[]) =>
        (await checked(centre, { passes: passes(row, ...more) })).codesOf('passes', 'PS')
      expect(await refusedBy('PS,P-PASS,L,SQ,2029-10-01,2031-09-30,10,8,60,225.00')).toEqual([
        'MONEY_CHANGED_AFTER_LOAD',
      ])
      expect(await refusedBy('PS,P-PASS,K,SA,2029-10-01,2031-09-30,10,8,60,225.00')).toEqual([
        'MONEY_CHANGED_AFTER_LOAD',
      ])
      expect(await refusedBy(SQUASH_PASS, 'PS,P-PASS,K,SA,2029-10-01,2031-09-30,10,8,60,225.00')).toEqual([
        'MONEY_CHANGED_AFTER_LOAD',
      ])
    }, 300_000)

    it('a use that arrived after the check fails the run, and the next check says so by row', async () => {
      const { centre } = await load({ passes: passes(SQUASH_PASS) })
      const { pass } = await passOf(centre)
      const prepared = await harness.prepare(
        centre,
        folder({ passes: passes('PS,P-PASS,K,SQ,2029-10-01,2031-09-30,10,7,60,225.00') }),
      )
      await onCentre(centre, (tx) =>
        tx.passUse.create({
          data: {
            centreId: centre.id,
            allowanceId: pass.allowances[0]?.id ?? '',
            actorKind: ActorKind.staff,
            kind: PassUseKind.desk_visit,
            delta: -1,
          },
        }),
      )
      await expect(
        harness.commit({ batchId: prepared.batchId, reportSha8: prepared.report.reportSha8, acceptSkips: 0 }),
      ).rejects.toMatchObject({ code: 'CHUNK_FAILED' })
      expect((await passOf(centre)).heldMinor).toBe(VALUE_OF_PASS)
      const next = await harness.check({ batchId: prepared.batchId, outDir: harness.outDir })
      expect(next.blockerCount).toBe(1)
    }, 300_000)
  })

  describe('vouchers', () => {
    it('the hash and last four, no purchaser and no PDF, its value from migration_equity; no code anywhere', async () => {
      const { centre, batchId } = await load({ passes: passes(SQUASH_PASS), gift_vouchers: vouchers(VOUCHER) })
      const { voucher, heldMinor, entries } = await voucherOf(centre)
      expect(voucher).toMatchObject({
        codeLast4: '1234',
        faceValueMinor: 100_000,
        purchaserProfileId: null,
        documentId: null,
        orderLineId: null,
        currency: 'CZK',
      })
      expect(voucher.codeHash).toMatch(/^[0-9a-f]{64}$/)
      expect(heldMinor).toBe(VALUE_OF_VOUCHER)
      expect(entries.map(({ transaction }) => transaction)).toEqual([
        { kind: 'opening_balance', actorKind: ActorKind.import },
      ])
      expect(await equityOf(centre)).toBe(VALUE_OF_PASS + VALUE_OF_VOUCHER)
      const rows = await stagedRows(db, centre.id, batchId)
      expect(JSON.stringify(rows.filter(({ file }) => file === 'gift_vouchers'))).not.toMatch(/stary-kod/i)
      const { lines } = await harness.verify(batchId)
      expect(differing(lines)).toEqual([])
      expect(lines.find(({ check }) => check === 'equity_identity')).toMatchObject({
        expected: VALUE_OF_PASS + VALUE_OF_VOUCHER,
        found: VALUE_OF_PASS + VALUE_OF_VOUCHER,
      })
    }, 180_000)

    it('a used-up voucher opens nothing and is still there; one with more left than its face blocks', async () => {
      const { centre } = await load({ gift_vouchers: vouchers('V1,P-V,KOD-PRAZDNY-0001-AB,1000.00,0.00,') })
      const { voucher, heldMinor } = await voucherOf(centre)
      expect(heldMinor).toBe(0)
      expect(voucher.validUntil).toBeNull()
      const { codesOf } = await checked(await freshCentre(db), {
        gift_vouchers: vouchers('V2,P-V,KOD-MOC-0001-ABCDEF,100.00,200.00,'),
      })
      expect(codesOf('gift_vouchers', 'V2')).toEqual(['CONFIG_INVALID'])
    }, 180_000)

    it('one code, as the gate hashes it, on two rows blocks both; on the wrong product blocks', async () => {
      const { codesOf } = await checked(await freshCentre(db), {
        gift_vouchers: vouchers(
          'V1,P-V,Kod-Dvakrat-1-ABCDE,100.00,50.00,',
          'V2,P-V,kod dvakrat 1 abcde,100.00,50.00,',
          'V3,P-PASS,KOD-JINY-0001-ABCDE,100.00,50.00,',
        ),
      })
      expect(codesOf('gift_vouchers', 'V1')).toEqual(['VOUCHER_CODE_REPEATED'])
      expect(codesOf('gift_vouchers', 'V2')).toEqual(['VOUCHER_CODE_REPEATED'])
      expect(codesOf('gift_vouchers', 'V3')).toEqual(['HOLDING_PRODUCT_KIND'])
    }, 120_000)

    describe('how short a code may be', () => {
      const ROWS = [
        'V1,P-V,AB12,100.00,50.00,',
        'V2,P-V,ABCDE,100.00,50.00,',
        'V3,P-V,ABC-123,100.00,50.00,',
        'V4,P-V,ABC1234,100.00,50.00,',
        'V5,P-V,ABCD1234,100.00,50.00,',
        'V6,P-V,FAKE-KOD-0001-AB,100.00,50.00,',
        'V7,P-V,Fake kod 0001-ABCDE,100.00,50.00,',
        `V8,P-V,${'X'.repeat(300)},100.00,50.00,`,
      ]
      const IDS = ['V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8']
      const EXPECTED = [
        ['VOUCHER_CODE_SHORT'],
        ['VOUCHER_CODE_SHORT'],
        ['VOUCHER_CODE_WEAK'],
        ['VOUCHER_CODE_WEAK'],
        ['VOUCHER_CODE_WEAK'],
        ['VOUCHER_CODE_WEAK'],
        [],
        ['TEXT_TOO_LONG'],
      ]

      it('under 6 blocks and keeps nothing; 6 to 15 warns, with no last four under 8; on a second check too', async () => {
        const centre = await freshCentre(db)
        const { batchId, report, codesOf } = await checked(centre, { gift_vouchers: vouchers(...ROWS) })
        expect(IDS.map((id) => codesOf('gift_vouchers', id))).toEqual(EXPECTED)
        expect(report.blockerCount).toBe(3)

        const again = await harness.check({ batchId, outDir: harness.outDir })
        expect(again.blockerCount).toBe(3)
        const rows = (await stagedRows(db, centre.id, batchId)).filter(({ file }) => file === 'gift_vouchers')
        const row = (id: string) => rows.find(({ external_id: rowId }) => rowId === id)
        expect(IDS.map((id) => row(id)?.problems?.map(({ code }) => code) ?? [])).toEqual(EXPECTED)
        expect(row('V3')?.problems?.[0]?.severity).toBe('warning')
        expect(JSON.stringify(rows)).not.toMatch(/AB12|ABCDE|ABC-?123|ABCD1234|FAKE-KOD|Fake kod|XXX/)
        for (const id of ['V1', 'V2', 'V8']) {
          expect(row(id)?.normalized).not.toHaveProperty('code_hash')
          expect(row(id)?.normalized).not.toHaveProperty('code_last4')
        }
        expect(row('V3')?.normalized?.code_hash).toBe(testVoucherCodeHash('ABC-123'))
        expect(row('V4')?.normalized?.code_hash).toBe(testVoucherCodeHash('ABC1234'))
        expect(row('V3')?.normalized).not.toHaveProperty('code_last4')
        expect(row('V4')?.normalized).not.toHaveProperty('code_last4')
        expect(row('V5')?.normalized?.code_last4).toBe('1234')
        expect(row('V6')?.normalized?.code_last4).toBe('01AB')
        expect(row('V7')?.normalized?.code_last4).toBe('BCDE')
      }, 180_000)

      it('a warned code loads and honours its printed value; under 8 with a blank last four', async () => {
        const { centre, batchId, report } = await load({
          gift_vouchers: vouchers('V1,P-V,ABC-1234,1000.00,600.00,', 'V2,P-V,POUKAZ-1234,1000.00,300.00,'),
        })
        expect(report.warningCount).toBeGreaterThanOrEqual(2)
        const blank = await voucherOf(centre, 'V1')
        expect(blank.voucher).toMatchObject({ codeLast4: null, codeHash: testVoucherCodeHash('abc 1234') })
        expect(blank.heldMinor).toBe(VALUE_OF_VOUCHER)
        const kept = await voucherOf(centre, 'V2')
        expect(kept.voucher).toMatchObject({ codeLast4: '1234', codeHash: testVoucherCodeHash('POUKAZ1234') })
        expect(kept.heldMinor).toBe(30_000)
        expect(differing((await harness.verify(batchId)).lines)).toEqual([])
      }, 180_000)
    })

    it('a delta while only opening entries; another date with the same figure posts nothing; the same again writes nothing', async () => {
      const { centre } = await load({ gift_vouchers: vouchers(VOUCHER) })
      const changed = await load(
        { gift_vouchers: vouchers('V1,P-V,Fake-Stary-kod-1234,1000.00,450.00,2031-12-31') },
        centre,
      )
      let state = await voucherOf(centre)
      expect(state.heldMinor).toBe(45_000)
      expect(state.entries.map(({ transaction }) => transaction.kind)).toEqual(['opening_balance', 'opening_balance'])
      expect(differing((await harness.verify(changed.batchId)).lines)).toEqual([])

      const dated = await load(
        { gift_vouchers: vouchers('V1,P-V,Fake-Stary-kod-1234,1000.00,450.00,2032-06-30') },
        centre,
      )
      expect(dated.result.steps.find(({ file }) => file === 'gift_vouchers')).toMatchObject({ inserted: 0, updated: 1 })
      state = await voucherOf(centre)
      expect(state.heldMinor).toBe(45_000)
      expect(state.entries).toHaveLength(2)
      expect(state.voucher.validUntil?.toISOString().slice(0, 10)).toBe('2032-06-30')

      const again = await load(
        { gift_vouchers: vouchers('V1,P-V,Fake-Stary-kod-1234,1000.00,450.00,2032-06-30') },
        centre,
      )
      expect(writesOf(again.result)).toBe(0)
    }, 300_000)

    it('refused once spent; another code is refused whatever the figure', async () => {
      const { centre } = await load({ gift_vouchers: vouchers(VOUCHER) })
      const { voucher } = await voucherOf(centre)
      await onCentre(centre, (tx) =>
        postLedger(tx, {
          kind: 'voucher_redeem',
          actor: { kind: ActorKind.staff, staffId: null },
          occurredAt: new Date(),
          entries: [
            { account: { kind: 'gift_voucher', voucherId: voucher.id }, amountMinor: 10_000 },
            { account: { kind: 'system', system: 'revenue' }, amountMinor: -10_000 },
          ],
        }),
      )
      const spent = await checked(centre, {
        gift_vouchers: vouchers('V1,P-V,Fake-Stary-kod-1234,1000.00,500.00,2031-12-31'),
      })
      expect(spent.codesOf('gift_vouchers', 'V1')).toEqual(['MONEY_CHANGED_AFTER_LOAD'])
      const code = await checked(centre, {
        gift_vouchers: vouchers('V1,P-V,JINY-KOD-0001-ABCDE,1000.00,600.00,2031-12-31'),
      })
      expect(code.codesOf('gift_vouchers', 'V1')).toEqual(['MONEY_CHANGED_AFTER_LOAD'])
      const dated = await checked(centre, {
        gift_vouchers: vouchers('V1,P-V,Fake-Stary-kod-1234,1000.00,600.00,2032-01-31'),
      })
      expect(dated.codesOf('gift_vouchers', 'V1')).toEqual([])
    }, 300_000)

    it('a code already live here: adopted when it holds the figure, a ref only; refused when not', async () => {
      const centre = await freshCentre(db)
      await load({ gift_vouchers: vouchers(VOUCHER) }, centre)
      const before = await equityOf(centre)
      const other = folder({ gift_vouchers: vouchers('Z9,P-V,fake stary kod 1234,1000.00,600.00,2031-12-31') })
      const adopted = await harness.commitFolder(centre, other, 'druhy-zdroj')
      expect(await equityOf(centre)).toBe(before)
      expect(differing((await harness.verify(adopted.batchId)).lines)).toEqual([])

      const wrong = await harness.prepare(
        centre,
        folder({ gift_vouchers: vouchers('Z8,P-V,fake stary kod 1234,1000.00,300.00,2031-12-31') }),
        'treti-zdroj',
      )
      const rows = await stagedRows(db, centre.id, wrong.batchId)
      expect(rows.find(({ external_id: id }) => id === 'Z8')?.problems).toEqual([
        expect.objectContaining({ code: 'MONEY_CHANGED_AFTER_LOAD' }),
      ])
    }, 300_000)

    it('deleted from a full export, a voucher and a pass block, and a membership is kept with a warning', async () => {
      const centre = await freshCentre(db)
      await load(
        {
          passes: passes(SQUASH_PASS),
          gift_vouchers: vouchers(VOUCHER),
          memberships: csv(MEMBERSHIP_HEADER, 'M1,P-CLEN,K,2029-09-01,2030-08-31'),
        },
        centre,
      )
      const dir = folder({
        passes: passes('JINA,P-PASS,K,SQ,2029-10-01,2031-09-30,10,8,60,'),
        gift_vouchers: vouchers('V2,P-V,KOD-DRUHY-0002-ABCD,1000.00,600.00,'),
        memberships: csv(MEMBERSHIP_HEADER, 'M2,P-CLEN,L,2029-09-01,2030-08-31'),
      })
      changeManifest(dir, { fullExport: true })
      const { report } = await harness.prepare(centre, dir)
      expect(report.blockerCount).toBe(2)
    }, 300_000)
  })

  describe('memberships', () => {
    const groupRows = (centre: FreshCentre) =>
      onCentre(centre, (tx) =>
        tx.customerGroupMembership.findMany({ where: { centreId: centre.id }, orderBy: { id: 'asc' } }),
      )

    it('the membership with its terms copied and its group row, source imported, dates as they are', async () => {
      const files = {
        products: csv(
          PRODUCT_HEADER.replace('group_id,', 'group_id,horizon_days,'),
          'P-CLEN,membership,Členství,1500.00,2100,,12,G-M,90,,,',
        ),
        memberships: csv(MEMBERSHIP_HEADER, 'M1,P-CLEN,K,2029-09-01,2030-08-31'),
      }
      const { centre, batchId } = await load(files)
      const id = await targetOf(centre, 'membership', 'M1')
      const membership = await onCentre(centre, (tx) => tx.membership.findUniqueOrThrow({ where: { id } }))
      expect(membership).toMatchObject({
        orderLineId: null,
        horizonDays: 90,
        freeMinutesPerPeriod: null,
        voidedAt: null,
      })
      expect(membership.startsOn.toISOString().slice(0, 10)).toBe('2029-09-01')
      expect(membership.endsOn.toISOString().slice(0, 10)).toBe('2030-08-31')
      const [row] = await groupRows(centre)
      expect(row).toMatchObject({ source: 'imported', membershipId: id })
      expect(row?.validUntil?.toISOString().slice(0, 10)).toBe('2030-08-31')
      await onCentre(centre, async (tx) => {
        expect(await tx.pass.count({ where: { centreId: centre.id } })).toBe(0)
      })
      expect(differing((await harness.verify(batchId)).lines)).toEqual([])
      expect(writesOf((await load(files, centre)).result)).toBe(0)
    }, 180_000)

    it('a group already held on those days: it loads, warned, with no second row', async () => {
      const centre = await freshCentre(db)
      const files = {
        group_memberships: csv('customer_id,group_id,valid_from,valid_until', 'K,G-M,2029-01-01,2029-12-31'),
        memberships: csv(
          MEMBERSHIP_HEADER,
          'M1,P-CLEN,K,2029-09-01,2030-08-31',
          'M2,P-CLEN,L,2029-09-01,2030-08-31',
          'M3,P-CLEN,L,2030-01-01,2030-12-31',
        ),
      }
      const { codesOf } = await checked(centre, files)
      expect(codesOf('memberships', 'M1')).toEqual(['MEMBERSHIP_GROUP_HELD'])
      expect(codesOf('memberships', 'M2')).toEqual([])
      expect(codesOf('memberships', 'M3')).toEqual(['MEMBERSHIP_GROUP_HELD'])
      await load(files, centre)
      await onCentre(centre, async (tx) => {
        expect(await tx.membership.count({ where: { centreId: centre.id } })).toBe(3)
      })
      expect((await groupRows(centre)).map(({ source, membershipId }) => [source, membershipId !== null])).toEqual([
        ['imported', false],
        ['imported', true],
      ])
    }, 240_000)

    it('a later end follows, on the group row too; another customer blocks', async () => {
      const { centre, batchId } = await load({
        memberships: csv(MEMBERSHIP_HEADER, 'M1,P-CLEN,K,2029-09-01,2030-08-31'),
      })
      expect(batchId).toEqual(expect.any(String))
      await load({ memberships: csv(MEMBERSHIP_HEADER, 'M1,P-CLEN,K,2029-09-01,2030-12-31') }, centre)
      const id = await targetOf(centre, 'membership', 'M1')
      const membership = await onCentre(centre, (tx) => tx.membership.findUniqueOrThrow({ where: { id } }))
      expect(membership.endsOn.toISOString().slice(0, 10)).toBe('2030-12-31')
      expect((await groupRows(centre))[0]?.validUntil?.toISOString().slice(0, 10)).toBe('2030-12-31')
      const { codesOf } = await checked(centre, {
        memberships: csv(MEMBERSHIP_HEADER, 'M1,P-CLEN,L,2029-09-01,2030-12-31'),
      })
      expect(codesOf('memberships', 'M1')).toEqual(['MONEY_CHANGED_AFTER_LOAD'])
    }, 300_000)

    it('needs its end: a row with none blocks at check', async () => {
      const { codesOf } = await checked(await freshCentre(db), {
        memberships: csv(MEMBERSHIP_HEADER, 'M1,P-CLEN,K,2029-09-01,'),
      })
      expect(codesOf('memberships', 'M1')).toContain('VALUE_REQUIRED')
    }, 120_000)
  })

  describe('really usable afterwards', () => {
    it('on its archived product and activity, a pass with uses left reads usable, as a sold one; past its end it ends', async () => {
      const { centre } = await load({ passes: passes(SQUASH_PASS) })
      freezeDate(AT_THE_DESK)
      const { pass } = await passOf(centre)
      const archived = await onCentre(centre, (tx) =>
        tx.pass.findUniqueOrThrow({
          where: { id: pass.id },
          select: {
            product: { select: { status: true } },
            allowances: { select: { activity: { select: { archivedAt: true } } } },
          },
        }),
      )
      expect(archived.product.status).toBe('archived')
      expect(archived.allowances.map(({ activity }) => activity.archivedAt)).toEqual([expect.any(Date)])
      const profile = await profileOf(db, centre.id, 'K')
      const holdingsUrl = centreUrl(
        centre.slug,
        `/${RECEPTION_PATH}/${RECEPTION_CUSTOMER_HOLDINGS_PATH.replace(`:${CUSTOMER_PARAM}`, profile.id)}`,
      )
      const read = async () => {
        const res = await request(server()).get(holdingsUrl).set(staff()).expect(200)
        return (res.body as { passes: { id: string; state: string }[] }).passes.map(({ id, state }) => ({ id, state }))
      }
      expect(await read()).toEqual([{ id: pass.id, state: 'usable' }])
      await onCentre(centre, (tx) =>
        tx.pass.update({ where: { id: pass.id }, data: { validUntil: new Date('2030-03-01T00:00:00.000Z') } }),
      )
      expect(await read()).toEqual([{ id: pass.id, state: 'expired' }])
    }, 180_000)

    it('a pass at the desk: the draw takes a use and its value, as a sold one; the last use takes what is left', async () => {
      const { centre } = await load({ passes: passes('PS,P-PASS,K,SQ,2029-10-01,2031-09-30,10,2,60,100.50') })
      await open(centre)
      const { pass } = await passOf(centre)
      const allowanceId = pass.allowances[0]?.id ?? ''
      const first = await drawAtDesk(centre, allowanceId, pass.id)
      expect(first.status).toBe(200)
      expect(first.body).toMatchObject({ id: pass.id })
      let state = await passOf(centre)
      expect(state.remaining).toEqual([1])
      expect(state.heldMinor).toBe(10_050)
      expect(state.entries.at(-1)?.transaction.kind).toBe('pass_settlement')
      await onCentre(centre, async (tx) => {
        expect(await tx.passUse.count({ where: { allowanceId, kind: PassUseKind.desk_visit } })).toBe(1)
      })
      expect((await drawAtDesk(centre, allowanceId, pass.id)).status).toBe(200)
      state = await passOf(centre)
      expect(state.remaining).toEqual([0])
      expect(state.heldMinor).toBe(0)
      const none = await drawAtDesk(centre, allowanceId, pass.id)
      expect(none.status).toBe(409)
    }, 180_000)

    it('a pass whose court service stays archived, bookable as imported, is drawn at the desk all the same', async () => {
      const { centre } = await load({ passes: passes(SQUASH_PASS) })
      await open(centre)
      const { pass } = await passOf(centre)
      const allowanceId = pass.allowances[0]?.id ?? ''
      // A centre that never restores what the import archived (data migration design §3.4).
      await onCentre(centre, (tx) =>
        tx.activity.update({ where: { id: pass.allowances[0]?.activityId }, data: { archivedAt: new Date() } }),
      )
      const profile = await profileOf(db, centre.id, 'K')
      const holdings = await request(server())
        .get(
          centreUrl(
            centre.slug,
            `/${RECEPTION_PATH}/${RECEPTION_CUSTOMER_HOLDINGS_PATH.replace(`:${CUSTOMER_PARAM}`, profile.id)}`,
          ),
        )
        .set(staff())
        .expect(200)
      expect(holdings.body.passes).toEqual([
        expect.objectContaining({
          id: pass.id,
          state: 'usable',
          allowances: [expect.objectContaining({ id: allowanceId, bookable: false, remaining: 8 })],
        }),
      ])
      const drawn = await request(server())
        .post(centreUrl(centre.slug, `/${RECEPTION_PASSES_PATH}/${pass.id}/${DRAW_PATH}`))
        .set(staff())
        .send({ allowanceId, uses: 1, clientRequestId: randomUUID() })
        .expect(200)
      expect(drawn.body.allowances).toEqual([expect.objectContaining({ id: allowanceId, remaining: 7 })])
      const state = await passOf(centre)
      expect(state.remaining).toEqual([7])
      expect(state.heldMinor).toBe(VALUE_OF_PASS - 22_500)
      await onCentre(centre, async (tx) => {
        const activity = await tx.activity.findUniqueOrThrow({
          where: { id: state.pass.allowances[0]?.activityId },
          select: { bookable: true, archivedAt: true },
        })
        expect(activity).toEqual({ bookable: true, archivedAt: expect.any(Date) })
      })
    }, 180_000)

    it('a pass on an imported future booking: settled in full, earns the use’s value, E2', async () => {
      const { centre } = await load({
        passes: passes(SQUASH_PASS),
        bookings: bookingsCsv({
          id: 'B1',
          customer_id: 'K',
          resource_id: 'K4',
          activity_id: 'SQ',
          starts_at: '2030-03-26T10:00',
          ends_at: '2030-03-26T11:00',
          status: 'upcoming',
          amount: '300.00',
          paid_amount: '0.00',
          created_at: '2029-12-01T09:00',
        }),
      })
      await open(centre)
      const { pass } = await passOf(centre)
      const booking = await bookingOf(db, centre.id, 'B1')
      await request(server())
        .post(centreUrl(centre.slug, `/${RECEPTION_PATH}/${BOOKINGS_PATH}/${booking.id}/${PASS_PATH}`))
        .set(staff())
        .send({ passId: pass.id, expectedUses: 1 })
        .expect(200)
      const state = await passOf(centre)
      expect(state.remaining).toEqual([7])
      expect(state.heldMinor).toBe(VALUE_OF_PASS - 22_500)
      expect((await bookingOf(db, centre.id, 'B1')).status).toBe('confirmed_paid')

      // A return reads back what the booking took: a use and its value, into the account the opening made.
      await request(server())
        .delete(centreUrl(centre.slug, `/${RECEPTION_PATH}/${BOOKINGS_PATH}/${booking.id}/${PASS_PATH}`))
        .set(staff())
        .expect(200)
      const back = await passOf(centre)
      expect(back.remaining).toEqual([8])
      expect(back.heldMinor).toBe(VALUE_OF_PASS)
    }, 180_000)

    it('a voucher at the desk: a code in lower case with spaces finds it, and it pays a debt', async () => {
      const { centre } = await load({
        gift_vouchers: vouchers(VOUCHER),
        debts: csv(
          'id,customer_id,booking_id,amount,currency,due_at,kind,label',
          'D1,K,,250.00,,2030-02-28T23:59,charge,Stará pohledávka',
        ),
      })
      await open(centre)
      const { voucher } = await voucherOf(centre)
      const checkUrl = centreUrl(centre.slug, `/${RECEPTION_PATH}/${CODES_PATH}/${CHECK_PATH}`)
      const found = await request(server())
        .post(checkUrl)
        .set(staff())
        .send({ code: 'fake stary kod 1234' })
        .expect(200)
      expect(found.body).toEqual({
        kind: 'voucher',
        reason: null,
        last4: '1234',
        remainingMinor: VALUE_OF_VOUCHER,
        validUntil: '2031-12-31',
      })
      const duePartId = await onCentre(centre, (tx) =>
        tx.externalRef
          .findFirstOrThrow({ where: { centreId: centre.id, entityType: 'debt', externalId: 'D1' } })
          .then(({ entityId }) => entityId),
      )
      await request(server())
        .post(centreUrl(centre.slug, `/${RECEPTION_PAYMENTS_PATH}`))
        .set(staff())
        .send({
          clientRequestId: randomUUID(),
          items: [{ duePartId, bookingId: null, amountMinor: 25_000 }],
          tenders: [{ tender: 'voucher', code: 'fake-stary-KOD-1234', amountMinor: 25_000 }],
        })
        .expect(201)
      const state = await voucherOf(centre)
      expect(state.heldMinor).toBe(VALUE_OF_VOUCHER - 25_000)
      expect(state.entries.at(-1)?.transaction.kind).toBe('voucher_redeem')
      await onCentre(centre, async (tx) => {
        expect(
          await tx.payment.count({ where: { centreId: centre.id, giftVoucherId: voucher.id, tender: 'voucher' } }),
        ).toBe(1)
      })
    }, 180_000)

    it('a weak code (review 2, finding 3): stored keyed, never plain, and it redeems at the desk', async () => {
      const { centre } = await load({ gift_vouchers: vouchers('V1,P-V,ABC-1234,1000.00,600.00,') })
      await open(centre)
      const { voucher } = await voucherOf(centre)
      expect(voucher.codeHash).toBe(testVoucherCodeHash('ABC1234'))
      expect(voucher.codeHash).not.toBe(plainVoucherCodeHash('ABC1234'))
      const found = await request(server())
        .post(centreUrl(centre.slug, `/${RECEPTION_PATH}/${CODES_PATH}/${CHECK_PATH}`))
        .set(staff())
        .send({ code: 'abc 1234' })
        .expect(200)
      expect(found.body).toEqual({
        kind: 'voucher',
        reason: null,
        last4: null,
        remainingMinor: VALUE_OF_VOUCHER,
        validUntil: null,
      })
    }, 180_000)

    describe('a void with no money: passes design §8.4', () => {
      const CHOICE = { reason: 'other' }
      const voidUrl = (centre: FreshCentre, kind: string, id: string) =>
        centreUrl(centre.slug, `/${RECEPTION_PATH}/${kind}/${id}/void`)
      const sendVoid = (centre: FreshCentre, kind: string, id: string, body: object = CHOICE) =>
        request(server())
          .post(`${voidUrl(centre, kind, id)}/imported`)
          .set(staff())
          .send(body)
      const preview = (centre: FreshCentre, kind: string, id: string) =>
        request(server())
          .get(`${voidUrl(centre, kind, id)}/preview`)
          .set(staff())
      const auditOf = (centre: FreshCentre, entityType: string, entityId: string) =>
        onCentre(centre, async (tx) => {
          const rows = await tx.auditLogEntry.findMany({
            where: { entityType, entityId },
            orderBy: { id: 'asc' },
            select: { newValues: true, actorKind: true },
          })
          return rows
        })
      const holdingsOf = async (centre: FreshCentre, customer: string) => {
        const { id } = await profileOf(db, centre.id, customer)
        const res = await request(server())
          .get(centreUrl(centre.slug, `/reception/customers/${id}/holdings`))
          .set(staff())
          .expect(200)
        return res.body as {
          passes: { importedVoidable: boolean; refundable: boolean; state: string }[]
          memberships: { importedVoidable: boolean; state: string }[]
          ended: { passes: { importedVoidable: boolean }[] }
        }
      }
      /** Back to before the doors open: `stage` refuses a centre in use, and a repeat load is what these ask about. */
      const preliveAgain = async (centre: FreshCentre) => {
        jest.useRealTimers()
        await db.centre.update({ where: { id: centre.id }, data: { status: 'prelive' } })
      }
      const NO_SPLIT = { gatewayMinor: 0, cashMinor: 0, terminalMinor: 0, creditMinor: 0 }

      it('a voucher: the value goes back against the opening, the code stops, verify agrees, a repeat load does not revive it', async () => {
        const OPEN_ENDED = 'V2,P-V,KOD-DRUHY-0002,500.00,499.99,'
        const files = {
          gift_vouchers: vouchers(VOUCHER, OPEN_ENDED),
          debts: csv(
            'id,customer_id,booking_id,amount,currency,due_at,kind,label',
            'D1,L,,250.00,,2030-02-28T23:59,charge,Dluh',
          ),
        }
        const { centre, batchId } = await load(files)
        await open(centre)
        const { voucher } = await voucherOf(centre)
        const { voucher: openEnded } = await voucherOf(centre, 'V2')
        const equity = await equityOf(centre)
        const refund = { clientRequestId: randomUUID(), target: 'credit', reason: 'customer_request' }

        // The refund's route stays what it says: nothing was paid here, so nothing is refunded here.
        const refused = await request(server())
          .post(voidUrl(centre, 'vouchers', voucher.id))
          .set(staff())
          .send(refund)
        expect([refused.status, refused.body.code]).toEqual([409, 'HOLDING_NOT_REFUNDABLE'])

        const read = await preview(centre, 'vouchers', voucher.id).expect(200)
        expect(read.body).toEqual({ refundableMinor: VALUE_OF_VOUCHER, refundSplit: NO_SPLIT })

        await sendVoid(centre, 'vouchers', voucher.id, {}).expect(400)
        await sendVoid(centre, 'vouchers', voucher.id, { reason: 'other', target: 'credit' }).expect(400)

        await sendVoid(centre, 'vouchers', voucher.id).expect(204)

        const state = await voucherOf(centre)
        expect(state.voucher.voidedAt).not.toBeNull()
        expect(state.heldMinor).toBe(0)
        expect(state.entries.at(-1)?.transaction).toEqual({ kind: 'order_adjustment', actorKind: 'staff' })
        expect(await equityOf(centre)).toBe(equity - VALUE_OF_VOUCHER)
        expect(await auditOf(centre, 'GiftVoucher', voucher.id)).toEqual([
          {
            actorKind: 'staff',
            newValues: expect.objectContaining({ last4: '1234', amountMinor: VALUE_OF_VOUCHER, reason: 'other' }),
          },
        ])

        // It stops at once, at the desk and online.
        const desk = await request(server())
          .post(centreUrl(centre.slug, `/${RECEPTION_PATH}/${CODES_PATH}/${CHECK_PATH}`))
          .set(staff())
          .send({ code: 'Fake-Stary-kod-1234' })
          .expect(200)
        expect(desk.body).toEqual({
          kind: 'voucher',
          reason: 'empty',
          last4: null,
          remainingMinor: null,
          validUntil: null,
        })
        const online = await request(server())
          .post(centreUrl(centre.slug, `/${CODES_PATH}/${CHECK_PATH}`))
          .set(getAuthHeader('test-customer'))
          .send({ code: 'Fake-Stary-kod-1234', activityId: randomUUID() })
          .expect(200)
        expect(online.body).toMatchObject({ kind: 'voucher', reason: 'empty' })
        const duePartId = await onCentre(centre, (tx) =>
          tx.externalRef
            .findFirstOrThrow({ where: { centreId: centre.id, entityType: 'debt', externalId: 'D1' } })
            .then(({ entityId }) => entityId),
        )
        const tender = await request(server())
          .post(centreUrl(centre.slug, `/${RECEPTION_PAYMENTS_PATH}`))
          .set(staff())
          .send({
            clientRequestId: randomUUID(),
            items: [{ duePartId, bookingId: null, amountMinor: 25_000 }],
            tenders: [{ tender: 'voucher', code: 'Fake-Stary-kod-1234', amountMinor: 25_000 }],
          })
        expect([tender.status, tender.body.code]).toEqual([409, 'HOLDING_VOID'])

        // Once only.
        const again = await sendVoid(centre, 'vouchers', voucher.id)
        expect([again.status, again.body.code]).toEqual([409, 'HOLDING_VOID'])
        const previewAgain = await preview(centre, 'vouchers', voucher.id)
        expect([previewAgain.status, previewAgain.body.code]).toEqual([409, 'HOLDING_VOID'])

        // The books: every line agrees, and the identity holds to the crown. The support grant reads the real clock.
        jest.useRealTimers()
        const lines = (await harness.verify(batchId)).lines
        expect(differing(lines)).toEqual([])
        const held = equity - VALUE_OF_VOUCHER
        expect(lines.find(({ check }) => check === 'equity_identity')).toMatchObject({ expected: held, found: held })

        // A repeat load: the same figure leaves it void; another figure or another code asks a person.
        await preliveAgain(centre)
        const repeat = await load(files, centre)
        expect(writesOf(repeat.result)).toBe(0)
        const kept = await voucherOf(centre)
        expect(kept.voucher.voidedAt).not.toBeNull()
        expect(kept.heldMinor).toBe(0)
        expect(await equityOf(centre)).toBe(held)
        const figure = await checked(centre, {
          ...files,
          gift_vouchers: vouchers('V1,P-V,Fake-Stary-kod-1234,1000.00,500.00,2031-12-31', OPEN_ENDED),
        })
        expect(figure.codesOf('gift_vouchers', 'V1')).toEqual(['MONEY_CHANGED_AFTER_LOAD'])
        const code = await checked(centre, {
          ...files,
          gift_vouchers: vouchers('V1,P-V,JINY-KOD-0001-ABCDE,1000.00,600.00,2031-12-31', OPEN_ENDED),
        })
        expect(code.codesOf('gift_vouchers', 'V1')).toEqual(['MONEY_CHANGED_AFTER_LOAD'])
        // The same code under a new id can't bring the money back either.
        const newId = await checked(centre, {
          ...files,
          gift_vouchers: vouchers('V9,P-V,Fake-Stary-kod-1234,1000.00,600.00,2031-12-31', OPEN_ENDED),
        })
        expect(newId.codesOf('gift_vouchers', 'V9')).toEqual(['MONEY_CHANGED_AFTER_LOAD'])

        // One open-ended voucher kept Poukazy on for ever; voided, the module can go.
        const modules = `/${PLATFORM_TAG}/${CENTRES_PATH}/${centre.id}/${MODULES_PATH}/vouchers`
        const asPlatform = { Host: platformHost, ...platformAdminToken() }
        const live = await request(server()).put(modules).set(asPlatform).send({ enabled: false })
        expect([live.status, live.body.code, live.body.details]).toEqual([409, 'MODULE_LIVE', ['live_vouchers:1']])
        await open(centre)
        await sendVoid(centre, 'vouchers', openEnded.id).expect(204)
        await request(server()).put(modules).set(asPlatform).send({ enabled: false }).expect(200)
      }, 600_000)

      it('a pass: with a value, with none, and used up; verify agrees, it can’t be drawn, a repeat load does not revive it', async () => {
        const NO_VALUE = 'PN,P-PASS,L,SQ,2029-10-01,2031-09-30,,5,60,'
        const USED_UP = 'PU,P-PASS,L,SA,2029-10-01,2031-09-30,10,0,60,'
        const files = { passes: passes(SQUASH_PASS, NO_VALUE, USED_UP) }
        const { centre, batchId } = await load(files)
        await open(centre)
        const { pass } = await passOf(centre)
        const { pass: noValue } = await passOf(centre, 'PN')
        const { pass: usedUp } = await passOf(centre, 'PU')
        const equity = await equityOf(centre)

        expect((await holdingsOf(centre, 'K')).passes).toEqual([
          expect.objectContaining({ importedVoidable: true, refundable: false }),
        ])
        expect((await preview(centre, 'passes', pass.id).expect(200)).body).toEqual({
          refundableMinor: VALUE_OF_PASS,
          refundSplit: NO_SPLIT,
        })
        expect((await preview(centre, 'passes', noValue.id).expect(200)).body.refundableMinor).toBe(0)

        await sendVoid(centre, 'passes', pass.id).expect(204)
        const state = await passOf(centre)
        expect(state.pass.voidedAt).not.toBeNull()
        expect(state.remaining).toEqual([0])
        expect(state.heldMinor).toBe(0)
        expect(state.entries.at(-1)?.transaction).toEqual({ kind: 'order_adjustment', actorKind: 'staff' })
        expect(await equityOf(centre)).toBe(equity - VALUE_OF_PASS)
        expect(await auditOf(centre, 'Pass', pass.id)).toEqual([
          {
            actorKind: 'staff',
            newValues: expect.objectContaining({ action: 'voided', amountMinor: VALUE_OF_PASS, reason: 'other' }),
          },
        ])

        // No account at all: it ends, and nothing posts.
        await sendVoid(centre, 'passes', noValue.id).expect(204)
        const none = await passOf(centre, 'PN')
        expect(none.remaining).toEqual([0])
        expect(none.entries).toEqual([])
        const nothing = await sendVoid(centre, 'passes', usedUp.id)
        expect([nothing.status, nothing.body.code]).toEqual([409, 'HOLDING_NOT_REFUNDABLE'])

        const allowance = state.pass.allowances[0]?.id ?? ''
        const drawn = await drawAtDesk(centre, allowance, pass.id)
        expect([drawn.status, drawn.body.code]).toEqual([409, 'HOLDING_VOID'])

        jest.useRealTimers()
        expect(differing((await harness.verify(batchId)).lines)).toEqual([])

        await preliveAgain(centre)
        const repeat = await load(files, centre)
        expect(writesOf(repeat.result)).toBe(0)
        const kept = await passOf(centre)
        expect(kept.pass.voidedAt).not.toBeNull()
        expect(kept.remaining).toEqual([0])
        expect(kept.heldMinor).toBe(0)
        const changed = await checked(centre, {
          passes: passes('PS,P-PASS,K,SQ,2029-10-01,2031-09-30,10,9,60,225.00', NO_VALUE, USED_UP),
        })
        expect(changed.codesOf('passes', 'PS')).toEqual(['MONEY_CHANGED_AFTER_LOAD'])
      }, 600_000)

      it('a pass with a use on a booking still to come refuses as a sold one, until that use is back', async () => {
        const { centre } = await load({
          passes: passes(SQUASH_PASS),
          bookings: bookingsCsv({
            id: 'B1',
            customer_id: 'K',
            resource_id: 'K4',
            activity_id: 'SQ',
            starts_at: '2030-03-26T10:00',
            ends_at: '2030-03-26T11:00',
            status: 'upcoming',
            amount: '300.00',
            paid_amount: '0.00',
            created_at: '2029-12-01T09:00',
          }),
        })
        await open(centre)
        const { pass } = await passOf(centre)
        const booking = await bookingOf(db, centre.id, 'B1')
        const applied = centreUrl(centre.slug, `/${RECEPTION_PATH}/${BOOKINGS_PATH}/${booking.id}/${PASS_PATH}`)
        await request(server()).post(applied).set(staff()).send({ passId: pass.id, expectedUses: 1 }).expect(200)

        const read = await preview(centre, 'passes', pass.id)
        expect([read.status, read.body.code, read.body.details]).toEqual([409, 'PASS_HAS_UPCOMING_USES', [booking.id]])
        const refused = await sendVoid(centre, 'passes', pass.id)
        expect([refused.status, refused.body.code, refused.body.details]).toEqual([
          409,
          'PASS_HAS_UPCOMING_USES',
          [booking.id],
        ])
        expect((await passOf(centre)).pass.voidedAt).toBeNull()

        await request(server()).delete(applied).set(staff()).expect(200)
        await sendVoid(centre, 'passes', pass.id).expect(204)
        expect((await passOf(centre)).heldMinor).toBe(0)
      }, 300_000)

      it('a membership: its group row goes with it and no amount is asked; a repeat load does not revive it', async () => {
        const memberships = csv(MEMBERSHIP_HEADER, 'M1,P-CLEN,K,2029-09-01,2031-08-31')
        const { centre, batchId } = await load({ memberships })
        await open(centre)
        const id = await targetOf(centre, 'membership', 'M1')
        const rows = () =>
          onCentre(centre, (tx) =>
            tx.customerGroupMembership.findMany({ where: { centreId: centre.id, membershipId: id } }),
          )
        const equity = await equityOf(centre)
        expect((await holdingsOf(centre, 'K')).memberships).toEqual([
          expect.objectContaining({ importedVoidable: true }),
        ])
        expect((await preview(centre, 'memberships', id).expect(200)).body).toEqual({
          refundableMinor: 0,
          refundSplit: NO_SPLIT,
        })

        await sendVoid(centre, 'memberships', id).expect(204)

        const membership = await onCentre(centre, (tx) => tx.membership.findUniqueOrThrow({ where: { id } }))
        expect(membership.voidedAt).not.toBeNull()
        expect((await rows())[0]?.revokedAt).not.toBeNull()
        expect(await equityOf(centre)).toBe(equity)
        expect(await auditOf(centre, 'Membership', id)).toEqual([
          { actorKind: 'staff', newValues: expect.objectContaining({ amountMinor: 0, reason: 'other' }) },
        ])
        jest.useRealTimers()
        expect(differing((await harness.verify(batchId)).lines)).toEqual([])

        await preliveAgain(centre)
        await load({ memberships }, centre)
        const kept = await onCentre(centre, (tx) => tx.membership.findUniqueOrThrow({ where: { id } }))
        expect(kept.voidedAt).not.toBeNull()
        expect((await rows())[0]?.revokedAt).not.toBeNull()
        // Another end says the old system still has it: a person hears, and it doesn't quietly move a dead row.
        const later = await checked(centre, {
          memberships: csv(MEMBERSHIP_HEADER, 'M1,P-CLEN,K,2029-09-01,2031-12-31'),
        })
        expect(later.codesOf('memberships', 'M1')).toEqual(['MONEY_CHANGED_AFTER_LOAD'])
      }, 600_000)

      it('a membership’s group row is that membership’s: not revocable alone, not recomputed, shown so on the card', async () => {
        const { centre } = await load({ memberships: csv(MEMBERSHIP_HEADER, 'M1,P-CLEN,K,2029-09-01,2031-08-31') })
        await open(centre)
        const { id: profileId } = await profileOf(db, centre.id, 'K')
        const row = await onCentre(centre, (tx) =>
          tx.customerGroupMembership.findFirstOrThrow({ where: { centreId: centre.id, customerProfileId: profileId } }),
        )
        expect([row.source, row.membershipId]).toEqual(['imported', expect.any(String)])

        const revoke = await request(server())
          .post(centreUrl(centre.slug, `/customers/${profileId}/group-memberships/${String(row.id)}/revoke`))
          .set(staff())
        expect([revoke.status, revoke.body.code]).toEqual([409, 'GROUP_MEMBERSHIP_MANAGED'])
        expect(
          (
            await onCentre(centre, (tx) =>
              tx.customerGroupMembership.findUniqueOrThrow({ where: { id: row.id }, select: { revokedAt: true } }),
            )
          ).revokedAt,
        ).toBeNull()

        const card = await request(server())
          .get(centreUrl(centre.slug, `/customers/${profileId}/card`))
          .set(staff())
          .expect(200)
        expect(card.body.groups).toEqual([
          expect.objectContaining({ id: row.id, source: 'imported', revocable: false }),
        ])

        // A membership's group states no validity of its own, so this rule would give every row no end at all.
        await request(server())
          .patch(centreUrl(centre.slug, `/pricing/customer-groups/${row.groupId}`))
          .set(staff())
          .send({
            validity: { kind: 'permanent', untilDate: null, untilMmdd: null, months: null },
            applyToExisting: true,
          })
          .expect(200)
        const after = await onCentre(centre, (tx) =>
          tx.customerGroupMembership.findUniqueOrThrow({ where: { id: row.id }, select: { validUntil: true } }),
        )
        expect(after.validUntil).toEqual(row.validUntil)
      }, 300_000)
    })
  })

  describe('erasure and merge', () => {
    it('an erased holder: the pass blocks self-service, then goes anonymous with no ref; the next load tombstones it and verify agrees', async () => {
      const files = {
        passes: passes(SQUASH_PASS, 'PL,P-PASS,L,SQ,2029-10-01,2031-09-30,10,4,60,100.00'),
        memberships: csv(MEMBERSHIP_HEADER, 'M1,P-CLEN,K,2029-09-01,2031-08-31'),
        gift_vouchers: vouchers(VOUCHER),
      }
      const { centre } = await load(files)
      const { id: profileId } = await profileOf(db, centre.id, 'K')
      const step = new ProductsPersonalData()
      await onCentre(centre, async (tx) => {
        expect(
          await step.blockers(tx, {
            profileIds: [profileId],
            timezone: 'Europe/Prague',
            now: new Date('2030-03-24T00:00:00.000Z'),
          } as never),
        ).toEqual([{ blocker: 'pass', count: VALUE_OF_PASS }])
      })
      const before = await equityOf(centre)
      await eraseProfile(app as INestApplicationContext, harness, centre.id, profileId)

      await onCentre(centre, async (tx) => {
        const refs = await tx.externalRef.findMany({
          where: { centreId: centre.id, entityType: { in: ['pass', 'membership'] } },
          select: { externalId: true },
        })
        expect(refs.map(({ externalId }) => externalId)).toEqual(['PL'])
        expect(await tx.pass.count({ where: { centreId: centre.id, holderProfileId: profileId } })).toBe(1)
        // A bearer's value doesn't go with anyone: it names nobody, so its ref stays.
        expect(await tx.externalRef.count({ where: { centreId: centre.id, entityType: 'gift_voucher' } })).toBe(1)
      })

      const again = await load(files, centre)
      expect(writesOf(again.result)).toBe(0)
      const rows = await stagedRows(db, centre.id, again.batchId)
      expect(rows.filter(({ external_id: id }) => id === 'PS' || id === 'M1').map(({ plan }) => plan)).toEqual([
        'tombstoned',
        'tombstoned',
      ])
      expect(await equityOf(centre)).toBe(before)
      const { lines } = await harness.verify(again.batchId)
      expect(differing(lines)).toEqual([])
    }, 300_000)

    it('a merge: the survivor holds the pass and can draw it; a re-run writes nothing; a delta still follows', async () => {
      const files = { passes: passes('PL,P-PASS,L,SQ,2029-10-01,2031-09-30,10,4,60,100.00') }
      const { centre, batchId } = await load(files)
      const survivor = await profileOf(db, centre.id, 'K')
      const duplicate = await profileOf(db, centre.id, 'L')
      await mergeProfiles(db, centre.id, survivor.id, duplicate.id)
      const input = {
        survivorId: survivor.id,
        duplicateId: duplicate.id,
        survivorPersonId: survivor.id,
        duplicatePersonId: duplicate.id,
        now: new Date('2030-03-24T00:00:00.000Z'),
        actorAccountId: survivor.id,
      }
      const step = new ProductsProfileMerge()
      await onCentre(centre, async (tx) => {
        expect(await step.preview(tx, input)).toMatchObject({ passes: 1 })
        expect(await step.merge(tx, input)).toMatchObject({ passes: 1 })
      })
      const { pass } = await passOf(centre, 'PL')
      expect(pass.holderProfileId).toBe(survivor.id)
      expect(differing((await harness.verify(batchId)).lines)).toEqual([])
      expect(writesOf((await load(files, centre)).result)).toBe(0)

      const moved = await load({ passes: passes('PL,P-PASS,L,SQ,2029-10-01,2031-09-30,10,3,60,100.00') }, centre)
      expect((await passOf(centre, 'PL')).heldMinor).toBe(30_000)
      expect(differing((await harness.verify(moved.batchId)).lines)).toEqual([])
    }, 300_000)
  })

  describe('verify', () => {
    it('Σ vouchers and Σ pass value in the identity, to the crown, whatever was spent since; each line agrees', async () => {
      const { centre, batchId } = await load({
        passes: passes(SQUASH_PASS, 'PL,P-PASS,L,SA,2029-10-01,,,3,60,33.33'),
        gift_vouchers: vouchers(VOUCHER, 'V2,P-V,KOD-DRUHY-0002-ABCD,500.00,499.99,'),
        credit_balances: csv('customer_id,balance,as_of', 'K,100.01,2030-03-23'),
        debts: csv(
          'id,customer_id,booking_id,amount,currency,due_at,kind,label',
          'D1,L,,50.00,,2030-02-28T23:59,charge,Dluh',
        ),
      })
      const held = VALUE_OF_PASS + 9_999 + VALUE_OF_VOUCHER + 49_999 + 10_001 - 5_000
      expect(await equityOf(centre)).toBe(held)
      const verify = async () => (await harness.verify(batchId)).lines
      const lines = await verify()
      expect(differing(lines)).toEqual([])
      const line = (all: readonly VerifyLine[], check: string, file?: string) =>
        all.find((row) => row.check === check && (file === undefined || row.file === file))
      expect(line(lines, 'equity_identity')).toMatchObject({ expected: held, found: held })
      expect(line(lines, 'vouchers_amount')).toMatchObject({ source: 109_999, expected: 109_999, found: 109_999 })
      expect(line(lines, 'vouchers_per_row')).toMatchObject({ found: 0 })
      expect(line(lines, 'passes_value')).toMatchObject({ source: 189_999, expected: 189_999, found: 189_999 })
      expect(line(lines, 'passes_per_row')).toMatchObject({ found: 0 })
      expect(line(lines, 'passes_uses', 'SQ')).toMatchObject({ source: 8, expected: 8, found: 8 })
      expect(line(lines, 'passes_uses', 'SA')).toMatchObject({ source: 3, expected: 3, found: 3 })
      expect(lines.some(({ check }) => (check as string) === 'not_loaded')).toBe(false)

      // A spend moves the balance, never what was opened: still no difference.
      const { voucher } = await voucherOf(centre)
      await onCentre(centre, (tx) =>
        postLedger(tx, {
          kind: 'voucher_redeem',
          actor: { kind: ActorKind.staff, staffId: null },
          occurredAt: new Date(),
          entries: [
            { account: { kind: 'gift_voucher', voucherId: voucher.id }, amountMinor: 10_000 },
            { account: { kind: 'system', system: 'revenue' }, amountMinor: -10_000 },
          ],
        }),
      )
      expect(differing(await verify())).toEqual([])
    }, 240_000)

    it('catches a pass or a voucher that holds another figure than its row, and the old system’s own totals', async () => {
      const centre = await freshCentre(db)
      const dir = folder({ passes: passes(SQUASH_PASS), gift_vouchers: vouchers(VOUCHER) })
      changeManifest(dir, { controlTotals: { activePasses: 1, remainingVoucherValue: '600.00' } })
      const { batchId } = await harness.commitFolder(centre, dir)
      const first = await harness.verify(batchId)
      expect(differing(first.lines)).toEqual([])
      expect(first.lines.find(({ check }) => check === 'passes_control')).toMatchObject({
        source: 1,
        found: 1,
        difference: 0,
      })
      expect(first.lines.find(({ check }) => check === 'vouchers_control')).toMatchObject({
        source: VALUE_OF_VOUCHER,
        found: VALUE_OF_VOUCHER,
        difference: 0,
      })
      const { pass } = await passOf(centre)
      await onCentre(centre, async (tx) => {
        await tx.passUse.create({
          data: {
            centreId: centre.id,
            allowanceId: pass.allowances[0]?.id ?? '',
            actorKind: ActorKind.import,
            kind: PassUseKind.opening_balance,
            delta: -1,
          },
        })
      })
      const after = await harness.verify(batchId)
      expect(after.lines.filter(({ difference }) => difference !== 0).map(({ check }) => check)).toEqual([
        'passes_uses',
        'passes_per_row',
      ])
    }, 240_000)
  })

  describe('a module that is off: centre modules design §12', () => {
    it('with Permanentky off a live pass blocks; one used up or ended loads, warned, and nothing is stranded', async () => {
      const centre = await freshCentre(db)
      await db.centre.update({ where: { id: centre.id }, data: { modulePasses: false } })
      const refused = await checked(centre, { passes: passes(SQUASH_PASS) })
      expect(refused.codesOf('passes', 'PS')).toEqual(['MODULE_OFF_LIVE'])
      const history = {
        passes: passes(
          'PS,P-PASS,K,SQ,2029-10-01,2031-09-30,10,0,60,100.00',
          'PE,P-PASS,K,SQ,2029-01-01,2029-12-31,10,4,60,100.00',
        ),
      }
      const { codesOf } = await checked(centre, history)
      expect(codesOf('passes', 'PS')).toEqual(['MODULE_OFF_HISTORY'])
      expect(codesOf('passes', 'PE')).toEqual(['MODULE_OFF_HISTORY'])
      const { batchId } = await load(history, centre)
      expect((await passOf(centre, 'PE')).remaining).toEqual([4])
      expect(differing((await harness.verify(batchId)).lines)).toEqual([])
    }, 240_000)

    it('with Poukazy off a live voucher blocks, a used one loads, and discount codes load hidden', async () => {
      const centre = await freshCentre(db)
      await db.centre.update({ where: { id: centre.id }, data: { moduleVouchers: false } })
      const refused = await checked(centre, { gift_vouchers: vouchers(VOUCHER) })
      expect(refused.codesOf('gift_vouchers', 'V1')).toEqual(['MODULE_OFF_LIVE'])
      const { batchId } = await load(
        {
          gift_vouchers: vouchers('V1,P-V,KOD-PRAZDNY-0001-AB,1000.00,0.00,'),
          discount_codes: csv('id,code,percent_bp', 'D1,STARY-KOD-JARO-2030,1000'),
        },
        centre,
      )
      expect((await voucherOf(centre)).heldMinor).toBe(0)
      await onCentre(centre, async (tx) => {
        expect(await tx.discountCode.count({ where: { centreId: centre.id } })).toBe(1)
      })
      expect(differing((await harness.verify(batchId)).lines)).toEqual([])
    }, 240_000)
  })
})
