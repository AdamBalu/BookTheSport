import { INestApplicationContext } from '@nestjs/common'
import { Workbook } from 'exceljs'

import { ActorKind, LedgerTransactionKind, Tender } from '../../generated/prisma'
import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { paymentEntries, postLedger } from '../../src/sales/ledger/posting'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { createTestTaskContext } from '../create-app'
import { ownerBooking } from '../utils/booking.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { folderOf, stagedRows } from '../utils/import.utils'
import {
  bookingOf,
  bookingsCsv,
  commitHarness,
  csv,
  customersCsv,
  FreshCentre,
  freshCentre,
  profileOf,
  writesOf,
} from '../utils/import-commit.utils'

const CONFIG = {
  activities: csv(
    'id,name,sort_order,slot_minutes,min_minutes,max_minutes,offered_minutes,horizon_days,pay_later_allowed',
    'SQ,Squash,1,30,30,120,30;60,14,false',
  ),
  resources: csv(
    'id,name,activity_id,sort_order,surface,indoor,floodlights',
    'K4,Kurt 4,SQ,1,carpet,true,false',
    'K5,Kurt 5,SQ,2,carpet,true,false',
  ),
  customers: customersCsv({ id: 'K', first_name: 'Jana', last_name: 'Modelová' }),
}
const CUTOVER = '2030-03-23T22:00:00+01:00'
const PRICE = 30_000
const FUTURE: Readonly<Record<string, string>> = {
  id: 'F',
  customer_id: 'K',
  resource_id: 'K4',
  activity_id: 'SQ',
  starts_at: '2030-03-26T10:00',
  ends_at: '2030-03-26T11:00',
  status: 'upcoming',
  amount: '300.00',
  paid_amount: '100.00',
}

/** Data migration design §5.3, §5.4, plan's I11 additions: what a final load does to a booking loaded before. */
describe('Commit: re-runs of bookings', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  const onCentre = <T>(centre: FreshCentre, fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, centre.id, fn)

  const load = (centre: FreshCentre, rows: readonly Readonly<Record<string, string>>[], fullExport = false) => {
    const dir = harness.remember(
      folderOf({ ...CONFIG, bookings: bookingsCsv(...rows) }, { cutoverAt: CUTOVER, fullExport, controlTotals: {} }),
    )
    return harness.commitFolder(centre, dir)
  }

  const money = (centre: FreshCentre, bookingId: string) =>
    onCentre(centre, async (tx) => {
      const rows = await tx.ledgerEntry.findMany({
        where: { bookingId, account: { kind: 'order' } },
        select: { amountMinor: true, transaction: { select: { kind: true, actorKind: true } } },
        orderBy: { id: 'asc' },
      })
      return rows.map((row) => [row.transaction.kind, row.transaction.actorKind, Number(row.amountMinor)])
    })

  const equity = (centre: FreshCentre) =>
    onCentre(centre, async (tx) => {
      const [row] = await tx.$queryRawUnsafe<{ equity: number; unbalanced: number }[]>(
        `SELECT (SELECT coalesce(sum(e.amount_minor), 0)::int FROM ledger_entry e JOIN ledger_account a ON a.id = e.account_id
                 WHERE a.kind = 'migration_equity' AND e.centre_id = $1::uuid) AS equity,
                (SELECT count(*)::int FROM (SELECT transaction_id FROM ledger_entry WHERE centre_id = $1::uuid
                                            GROUP BY 1 HAVING sum(amount_minor) <> 0) t) AS unbalanced`,
        centre.id,
      )
      return row
    })

  const outboxOf = (centre: FreshCentre) =>
    onCentre(centre, (tx) => tx.notificationOutbox.count({ where: { centreId: centre.id } }))

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule))
    await seedCentres(db)
    await seedIdentities(db)
    harness = commitHarness(context, db)
  }, 120_000)

  afterAll(async () => {
    harness.cleanup()
    await context.close()
  })

  it('an identical run writes nothing, and posts nothing', async () => {
    const centre = await freshCentre(db)
    const history = { ...FUTURE, id: 'H', status: 'played', starts_at: '2030-03-10T10:00', ends_at: '2030-03-10T11:00' }
    await load(centre, [FUTURE, history])
    const before = await money(centre, (await bookingOf(db, centre.id, 'F')).id)

    const second = await load(centre, [FUTURE, history])

    expect(writesOf(second.result)).toBe(0)
    expect(await money(centre, (await bookingOf(db, centre.id, 'F')).id)).toEqual(before)
  }, 120_000)

  it('a changed future booking follows: time, court, line, part, the difference posted, one status event, no mail', async () => {
    const centre = await freshCentre(db)
    await load(centre, [FUTURE])
    const first = await bookingOf(db, centre.id, 'F')
    expect(first.status).toBe('confirmed_unpaid')

    const changed = {
      ...FUTURE,
      resource_id: 'K5',
      starts_at: '2030-03-27T10:00',
      ends_at: '2030-03-27T11:30',
      amount: '450.00',
      paid_amount: '450.00',
      label: 'Hodina a půl',
    }
    const { result } = await load(centre, [changed])

    const after = await bookingOf(db, centre.id, 'F')
    expect(after.id).toBe(first.id)
    expect(after).toMatchObject({
      status: 'confirmed_paid',
      origin: 'imported',
      payLater: false,
      version: 0,
      startsAt: new Date('2030-03-27T09:00:00.000Z'),
      endsAt: new Date('2030-03-27T10:30:00.000Z'),
    })
    expect(after.resourceId).not.toBe(first.resourceId)
    expect(after.orderLines).toEqual([
      expect.objectContaining({ kind: 'imported', amountMinor: 45_000, unitPriceMinor: 45_000, label: 'Hodina a půl' }),
    ])
    expect(after.order.dueParts).toEqual([
      expect.objectContaining({ amountMinor: 45_000, dueAt: new Date('2030-03-27T10:30:00.000Z') }),
    ])
    expect(after.events.map((event) => [event.kind, event.fromStatus, event.toStatus, event.actorKind])).toEqual([
      ['created', null, 'confirmed_unpaid', 'import'],
      ['status_changed', 'confirmed_unpaid', 'confirmed_paid', 'import'],
    ])
    expect(await money(centre, after.id)).toEqual([
      ['order_charge', 'import', PRICE],
      ['imported_settlement', 'import', -10_000],
      ['order_adjustment', 'import', 15_000],
      ['imported_settlement', 'import', -35_000],
    ])
    expect(await equity(centre)).toEqual({ equity: 45_000, unbalanced: 0 })
    expect(await outboxOf(centre)).toBe(0)
    expect(result.steps.find(({ file }) => file === 'bookings')).toMatchObject({ refs: 1 })

    // And the checksum it now holds reads as unchanged.
    expect(writesOf((await load(centre, [changed])).result)).toBe(0)
  }, 120_000)

  it('cancelled by the final load: stays imported, owes nothing, what was paid stays settled', async () => {
    const centre = await freshCentre(db)
    await load(centre, [FUTURE])

    await load(centre, [{ ...FUTURE, status: 'cancelled' }])

    const after = await bookingOf(db, centre.id, 'F')
    expect(after).toMatchObject({ status: 'cancelled', origin: 'imported', payLater: false })
    expect(after.order.status).toBe('cancelled')
    expect(await money(centre, after.id)).toEqual([
      ['order_charge', 'import', PRICE],
      ['imported_settlement', 'import', -10_000],
      ['order_adjustment', 'import', 10_000 - PRICE],
    ])
    const settlement = context.get<Settlement>(SETTLEMENT, { strict: false })
    await onCentre(centre, async (tx) => {
      expect(await settlement.owedPastDue(tx, after.bookerProfileId, new Date('2031-01-01T00:00:00Z'))).toBe(0)
    })
    expect(await equity(centre)).toEqual({ equity: 10_000, unbalanced: 0 })
  }, 120_000)

  it('played by the final load: stays imported, completed; still unpaid is a debt, and the report counts it', async () => {
    const centre = await freshCentre(db)
    await load(centre, [FUTURE])
    const played = {
      ...FUTURE,
      status: 'played',
      starts_at: '2030-03-22T10:00',
      ends_at: '2030-03-22T11:00',
    }

    const { report } = await load(centre, [played])

    const after = await bookingOf(db, centre.id, 'F')
    expect(after).toMatchObject({ status: 'completed', origin: 'imported' })
    expect(after.events.at(-1)).toMatchObject({ kind: 'status_changed', toStatus: 'completed', actorKind: 'import' })
    const settlement = context.get<Settlement>(SETTLEMENT, { strict: false })
    await onCentre(centre, async (tx) => {
      expect(await settlement.owedPastDue(tx, after.bookerProfileId, new Date('2030-03-24T00:00:00Z'))).toBe(20_000)
    })
    const workbook = new Workbook()
    await workbook.xlsx.readFile(report.reportPath)
    const rows: unknown[][] = []
    workbook.worksheets.forEach((sheet) => {
      sheet.eachRow((row) => rows.push(row.values as unknown[]))
    })
    const line = rows.find((row) => row.includes('Zákazníci, kterým se pro dluh odmítne online rezervace'))
    expect(line).toContain('1')
  }, 120_000)

  it('touched here: ours wins, and the source change is only reported', async () => {
    const centre = await freshCentre(db)
    await load(centre, [FUTURE])
    const first = await bookingOf(db, centre.id, 'F')
    await onCentre(centre, (tx) => tx.booking.update({ where: { id: first.id }, data: { version: 1 } }))

    const { batchId } = await load(centre, [{ ...FUTURE, amount: '999.00' }])

    const after = await bookingOf(db, centre.id, 'F')
    expect(after.orderLines[0]?.amountMinor).toBe(PRICE)
    const rows = await stagedRows(db, centre.id, batchId)
    expect(rows.find((row) => row.external_id === 'F')?.problems).toEqual([
      expect.objectContaining({ code: 'BOOKING_CHANGED_KEPT', severity: 'warning' }),
    ])
  }, 120_000)

  describe('money taken here since the load', () => {
    /** A card at the desk: what `syncPaid` leaves at version 0 while the booking stays part paid. */
    const paidAtTheDesk = async (centre: FreshCentre, externalId: string, amountMinor: number) => {
      const { id: bookingId, orderId } = await bookingOf(db, centre.id, externalId)
      await onCentre(centre, async (tx) => {
        const part = await tx.orderDuePart.findFirstOrThrow({ where: { orderId, purpose: 'charge' } })
        await postLedger(tx, {
          kind: LedgerTransactionKind.payment,
          actor: { kind: ActorKind.staff, staffId: centre.staffId },
          occurredAt: new Date('2030-03-23T12:00:00.000Z'),
          entries: paymentEntries({ tender: Tender.card_terminal, amountMinor, roundingMinor: 0 }, [
            { orderId, orderDuePartId: part.id, bookingId, amountMinor },
          ]),
        })
      })
      return bookingId
    }

    const balanceOf = (centre: FreshCentre, bookingId: string) =>
      onCentre(centre, async (tx) => {
        const rows = await tx.ledgerEntry.findMany({ where: { bookingId, account: { kind: 'order' } } })
        return rows.reduce((sum, row) => sum + Number(row.amountMinor), 0)
      })

    const kept = async (centre: FreshCentre, batchId: string, externalId: string) => {
      const rows = await stagedRows(db, centre.id, batchId)
      const row = rows.find(({ external_id: id }) => id === externalId)
      expect(row?.plan).toBe('unchanged')
      expect(row?.problems).toEqual([expect.objectContaining({ code: 'BOOKING_CHANGED_KEPT', severity: 'warning' })])
    }

    const agrees = async (batchId: string) => {
      const { lines, differences } = await harness.verify(batchId)
      expect(lines.filter(({ difference }) => difference !== 0)).toEqual([])
      expect(differences).toBe(0)
      return lines
    }

    it('a final load that says cancelled leaves it as it stands, and the card money with it', async () => {
      const centre = await freshCentre(db)
      await load(centre, [FUTURE])
      const bookingId = await paidAtTheDesk(centre, 'F', 10_000)
      const before = await money(centre, bookingId)

      const { batchId, report } = await load(centre, [{ ...FUTURE, status: 'cancelled', paid_amount: '100.00' }])

      expect(report.blockerCount).toBe(0)
      await kept(centre, batchId, 'F')
      expect(await bookingOf(db, centre.id, 'F')).toMatchObject({ status: 'confirmed_unpaid', version: 0 })
      expect(await money(centre, bookingId)).toEqual(before)
      expect(await balanceOf(centre, bookingId)).toBe(10_000)
      await agrees(batchId)
    }, 120_000)

    it('a final load that says paid in full leaves it at what was really settled', async () => {
      const centre = await freshCentre(db)
      await load(centre, [FUTURE])
      const bookingId = await paidAtTheDesk(centre, 'F', 10_000)

      const { batchId, report } = await load(centre, [{ ...FUTURE, paid_amount: '300.00' }])

      expect(report.blockerCount).toBe(0)
      await kept(centre, batchId, 'F')
      expect(await bookingOf(db, centre.id, 'F')).toMatchObject({ status: 'confirmed_unpaid', version: 0 })
      expect(await balanceOf(centre, bookingId)).toBe(10_000)
      await agrees(batchId)
    }, 120_000)

    it('a booking gone from a full export stays, and is no deletion', async () => {
      const centre = await freshCentre(db)
      const other = { ...FUTURE, id: 'O', resource_id: 'K5' }
      await load(centre, [FUTURE, other])
      const bookingId = await paidAtTheDesk(centre, 'F', 10_000)
      const before = await money(centre, bookingId)

      const { batchId, report } = await load(centre, [other], true)

      expect(report.blockerCount).toBe(0)
      expect(await bookingOf(db, centre.id, 'F')).toMatchObject({ status: 'confirmed_unpaid', version: 0 })
      expect(await money(centre, bookingId)).toEqual(before)
      expect((await agrees(batchId)).find(({ check }) => check === 'future_not_in_file')?.found).toBe(0)
    }, 120_000)

    it('money that came in after the check holds it too, and verify takes it as kept', async () => {
      const centre = await freshCentre(db)
      await load(centre, [FUTURE])
      const dir = harness.remember(
        folderOf(
          { ...CONFIG, bookings: bookingsCsv({ ...FUTURE, paid_amount: '200.00' }) },
          { cutoverAt: CUTOVER, fullExport: false, controlTotals: {} },
        ),
      )
      const { batchId, report } = await harness.prepare(centre, dir)
      expect((await stagedRows(db, centre.id, batchId)).find(({ external_id: id }) => id === 'F')?.plan).toBe('update')
      const bookingId = await paidAtTheDesk(centre, 'F', 5_000)

      await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })

      expect(await balanceOf(centre, bookingId)).toBe(15_000)
      await agrees(batchId)
    }, 120_000)

    it('with only imported money it still follows the source', async () => {
      const centre = await freshCentre(db)
      await load(centre, [FUTURE])

      const { batchId } = await load(centre, [{ ...FUTURE, paid_amount: '300.00' }])

      const after = await bookingOf(db, centre.id, 'F')
      expect(after.status).toBe('confirmed_paid')
      expect(await balanceOf(centre, after.id)).toBe(0)
      const rows = await stagedRows(db, centre.id, batchId)
      expect(rows.find(({ external_id: id }) => id === 'F')).toMatchObject({ plan: 'update', problems: null })
      await agrees(batchId)
    }, 120_000)
  })

  it('history changed in the source stays as imported', async () => {
    const centre = await freshCentre(db)
    const history = { ...FUTURE, id: 'H', status: 'played', starts_at: '2030-03-10T10:00', ends_at: '2030-03-10T11:00' }
    await load(centre, [history])

    const { batchId, result } = await load(centre, [{ ...history, amount: '999.00' }])

    expect((await bookingOf(db, centre.id, 'H')).orderLines[0]?.amountMinor).toBe(PRICE)
    expect(result.steps.find(({ file }) => file === 'bookings')).toEqual({
      file: 'bookings',
      inserted: 0,
      updated: 0,
      refs: 0,
    })
    const rows = await stagedRows(db, centre.id, batchId)
    expect(rows.find((row) => row.external_id === 'H')?.problems).toEqual([
      expect.objectContaining({ code: 'HISTORY_CHANGED_KEPT' }),
    ])
  }, 120_000)

  it('a past payment or a visit changed in the source stays as loaded, as the role forces', async () => {
    const centre = await freshCentre(db)
    const history = { ...FUTURE, id: 'H', status: 'played', starts_at: '2030-03-10T10:00', ends_at: '2030-03-10T11:00' }
    const files = (amount: string, time: string) => ({
      ...CONFIG,
      bookings: bookingsCsv(history),
      past_payments: csv(
        'id,customer_id,order_id,booking_id,paid_at,amount,currency,method_label,reference',
        `P,K,,H,2030-03-10T09:00,${amount},CZK,,`,
      ),
      visits: csv('id,customer_id,booking_id,day,checked_in_at', `V,K,H,2030-03-10,2030-03-10T${time}`),
    })
    await harness.commitFolder(centre, harness.remember(folderOf(files('300.00', '09:55'), { cutoverAt: CUTOVER })))

    const { batchId, result } = await harness.commitFolder(
      centre,
      harness.remember(folderOf(files('1.00', '09:58'), { cutoverAt: CUTOVER })),
    )

    expect(writesOf(result)).toBe(0)
    await onCentre(centre, async (tx) => {
      expect(await tx.importedPayment.findMany({ where: { centreId: centre.id } })).toEqual([
        expect.objectContaining({ amountMinor: PRICE }),
      ])
      expect(await tx.attendance.findMany({ where: { centreId: centre.id } })).toEqual([
        expect.objectContaining({ checkedInAt: new Date('2030-03-10T08:55:00.000Z') }),
      ])
    })
    const rows = await stagedRows(db, centre.id, batchId)
    for (const id of ['P', 'V']) {
      expect(rows.find((row) => row.external_id === id)?.problems).toEqual([
        expect.objectContaining({ code: 'HISTORY_CHANGED_KEPT', severity: 'warning' }),
      ])
    }
  }, 120_000)

  describe('a place this load frees (review H1): compared with the state the load leaves', () => {
    const NEW_HERE = { ...FUTURE, id: 'G', paid_amount: '0.00' }

    /** G has the first seq, so a commit that inserted before it changed would meet the old F. One row per chunk, too. */
    const finalLoad = async (centre: FreshCentre, rows: readonly Readonly<Record<string, string>>[], full = false) => {
      const stepsModule = await import('../../src/import/commit/chunks')
      const chunks = jest.spyOn(stepsModule, 'chunkRanges').mockImplementation((from, to, size) => {
        const ranges = []
        for (let at = from; at <= to; at += 1) ranges.push({ from: at, to: at })
        return size === undefined ? ranges : [{ from, to }]
      })
      try {
        return await load(centre, rows, full)
      } finally {
        chunks.mockRestore()
      }
    }
    const courtOf = async (centre: FreshCentre, id: string) => {
      const { resourceId } = await bookingOf(db, centre.id, id)
      return onCentre(centre, async (tx) => {
        const court = await tx.resource.findUniqueOrThrow({ where: { id: resourceId } })
        return court.name
      })
    }

    it('F cancelled, and G new in its place', async () => {
      const centre = await freshCentre(db)
      await load(centre, [FUTURE])

      const { report } = await finalLoad(centre, [NEW_HERE, { ...FUTURE, status: 'cancelled' }])

      expect(report.blockerCount).toBe(0)
      expect((await bookingOf(db, centre.id, 'F')).status).toBe('cancelled')
      expect((await bookingOf(db, centre.id, 'G')).status).toBe('confirmed_unpaid')
    }, 120_000)

    it('F moved to another court, and G new in its place', async () => {
      const centre = await freshCentre(db)
      await load(centre, [FUTURE])

      const { report } = await finalLoad(centre, [NEW_HERE, { ...FUTURE, resource_id: 'K5' }])

      expect(report.blockerCount).toBe(0)
      expect(await courtOf(centre, 'F')).toBe('Kurt 5')
      expect(await courtOf(centre, 'G')).toBe('Kurt 4')
    }, 120_000)

    it('F gone under fullExport, and G new in its place', async () => {
      const centre = await freshCentre(db)
      await load(centre, [FUTURE])

      const { report } = await finalLoad(centre, [NEW_HERE], true)

      expect(report.blockerCount).toBe(0)
      expect((await bookingOf(db, centre.id, 'F')).status).toBe('cancelled')
      expect(await courtOf(centre, 'G')).toBe('Kurt 4')
    }, 120_000)

    it('a partial export names no deletion: F stays, so G still blocks', async () => {
      const centre = await freshCentre(db)
      await load(centre, [FUTURE])

      const { report } = await harness.prepare(
        centre,
        harness.remember(
          folderOf({ ...CONFIG, bookings: bookingsCsv(NEW_HERE) }, { cutoverAt: CUTOVER, fullExport: false }),
        ),
      )

      expect(report.blockerCount).toBe(1)
    }, 120_000)

    it('two imported bookings swap courts', async () => {
      const centre = await freshCentre(db)
      const other = { ...FUTURE, id: 'E', resource_id: 'K5' }
      await load(centre, [FUTURE, other])

      const { batchId, report } = await finalLoad(centre, [
        { ...FUTURE, resource_id: 'K5' },
        { ...other, resource_id: 'K4' },
      ])

      expect(report.blockerCount).toBe(0)
      expect(await courtOf(centre, 'F')).toBe('Kurt 5')
      expect(await courtOf(centre, 'E')).toBe('Kurt 4')
      const after = await bookingOf(db, centre.id, 'F')
      expect(after.status).toBe('confirmed_unpaid')
      expect(after.events.map((event) => event.kind)).toEqual(['created'])
      expect((await harness.verify(batchId)).differences).toBe(0)
    }, 120_000)

    it('a status change among the moves says from what it came, once', async () => {
      const centre = await freshCentre(db)
      const other = { ...FUTURE, id: 'E', resource_id: 'K5' }
      await load(centre, [FUTURE, other])

      await finalLoad(centre, [
        { ...FUTURE, resource_id: 'K5', paid_amount: '300.00' },
        { ...other, resource_id: 'K4' },
      ])

      const after = await bookingOf(db, centre.id, 'F')
      expect(after.events.map((event) => [event.kind, event.fromStatus, event.toStatus])).toEqual([
        ['created', null, 'confirmed_unpaid'],
        ['status_changed', 'confirmed_unpaid', 'confirmed_paid'],
      ])
      expect(after.status).toBe('confirmed_paid')
    }, 120_000)

    it('a staff booking in the place still blocks: nothing in this load moves it', async () => {
      const centre = await freshCentre(db)
      await load(centre, [FUTURE])
      const first = await bookingOf(db, centre.id, 'F')
      await onCentre(centre, (tx) => tx.booking.update({ where: { id: first.id }, data: { version: 1 } }))

      const { report } = await harness.prepare(
        centre,
        harness.remember(
          folderOf(
            { ...CONFIG, bookings: bookingsCsv(NEW_HERE, { ...FUTURE, resource_id: 'K5' }) },
            { cutoverAt: CUTOVER, fullExport: false },
          ),
        ),
      )

      expect(report.blockerCount).toBe(1)
    }, 120_000)

    it('a row kept or unchanged writes nothing, so a place staff took since is no blocker for it', async () => {
      const centre = await freshCentre(db)
      await load(centre, [FUTURE])
      const first = await bookingOf(db, centre.id, 'F')
      await onCentre(centre, async (tx) => {
        const court = await tx.resource.findFirstOrThrow({ where: { centreId: centre.id, name: 'Kurt 5' } })
        await tx.booking.update({ where: { id: first.id }, data: { version: 1, resourceId: court.id } })
      })
      await onCentre(centre, (tx) =>
        ownerBooking(tx, {
          centreId: centre.id,
          profileId: first.bookerProfileId,
          activityId: first.activityId,
          resourceId: first.resourceId,
          startsAt: first.startsAt,
          endsAt: first.endsAt,
          currency: 'CZK',
          status: 'confirmed_unpaid',
        }),
      )

      const { report, batchId } = await load(centre, [{ ...FUTURE, label: 'Jinak' }])

      expect(report.blockerCount).toBe(0)
      const rows = await stagedRows(db, centre.id, batchId)
      expect(rows.find((row) => row.external_id === 'F')?.problems).toEqual([
        expect.objectContaining({ code: 'BOOKING_CHANGED_KEPT', severity: 'warning' }),
      ])
    }, 120_000)
  })

  describe('another customer or activity on a booking we hold (review H5)', () => {
    const SECOND = {
      ...CONFIG,
      activities: csv(
        'id,name,sort_order,slot_minutes,min_minutes,max_minutes,offered_minutes,horizon_days,pay_later_allowed',
        'SQ,Squash,1,30,30,120,30;60,14,false',
        'BA,Badminton,2,30,30,120,30;60,14,false',
      ),
      resources: csv(
        'id,name,activity_id,sort_order,surface,indoor,floodlights',
        'K4,Kurt 4,SQ,1,carpet,true,false',
        'K5,Kurt 5,SQ,2,carpet,true,false',
        'K4,Kurt 4,BA,1,carpet,true,false',
      ),
      customers: customersCsv(
        { id: 'K', first_name: 'Jana', last_name: 'Modelová' },
        { id: 'L', first_name: 'Lea', last_name: 'Jiná' },
      ),
    }
    const loadSecond = (centre: FreshCentre, rows: readonly Readonly<Record<string, string>>[]) =>
      harness.prepare(
        centre,
        harness.remember(
          folderOf({ ...SECOND, bookings: bookingsCsv(...rows) }, { cutoverAt: CUTOVER, controlTotals: {} }),
        ),
      )
    const commitSecond = (centre: FreshCentre, rows: readonly Readonly<Record<string, string>>[]) =>
      harness.commitFolder(
        centre,
        harness.remember(
          folderOf({ ...SECOND, bookings: bookingsCsv(...rows) }, { cutoverAt: CUTOVER, controlTotals: {} }),
        ),
      )
    const problemsOf = async (centre: FreshCentre, batchId: string, id: string) =>
      (await stagedRows(db, centre.id, batchId)).find((row) => row.external_id === id && row.file === 'bookings')
        ?.problems

    it.each([
      ['customer_id', { customer_id: 'L' }],
      ['activity_id', { activity_id: 'BA' }],
    ])(
      'a changed %s blocks, and the column is named',
      async (column, change) => {
        const centre = await freshCentre(db)
        await commitSecond(centre, [FUTURE])

        const { batchId, report } = await loadSecond(centre, [{ ...FUTURE, ...change }])

        expect(report.blockerCount).toBe(1)
        expect(await problemsOf(centre, batchId, 'F')).toEqual([
          expect.objectContaining({ code: 'BOOKING_PARTY_CHANGED', column, severity: 'blocker' }),
        ])
      },
      120_000,
    )

    it('the same row changed in anything else does not', async () => {
      const centre = await freshCentre(db)
      await commitSecond(centre, [FUTURE])

      const { report } = await loadSecond(centre, [{ ...FUTURE, amount: '400.00' }])

      expect(report.blockerCount).toBe(0)
    }, 120_000)

    it('a booking the source cancelled under someone else owes nothing, so it does not block', async () => {
      const centre = await freshCentre(db)
      await commitSecond(centre, [FUTURE])

      const { report } = await loadSecond(centre, [{ ...FUTURE, customer_id: 'L', status: 'cancelled' }])

      expect(report.blockerCount).toBe(0)
    }, 120_000)

    it('the way out the message gives: the old row cancelled with nothing paid, a new row under a new id', async () => {
      const centre = await freshCentre(db)
      await commitSecond(centre, [{ ...FUTURE, paid_amount: '300.00' }])
      const first = await bookingOf(db, centre.id, 'F')

      const { batchId, report } = await commitSecond(centre, [
        { ...FUTURE, id: 'F2', customer_id: 'L', paid_amount: '300.00' },
        { ...FUTURE, status: 'cancelled', paid_amount: '0.00' },
      ])

      expect(report.blockerCount).toBe(0)
      const moved = await bookingOf(db, centre.id, 'F2')
      expect(moved.bookerProfileId).not.toBe(first.bookerProfileId)
      expect(moved.status).toBe('confirmed_paid')
      expect((await bookingOf(db, centre.id, 'F')).status).toBe('cancelled')
      expect(await money(centre, first.id)).toEqual([
        ['order_charge', 'import', PRICE],
        ['imported_settlement', 'import', -PRICE],
        ['order_adjustment', 'import', -PRICE],
        ['imported_settlement', 'import', PRICE],
      ])
      expect(await equity(centre)).toEqual({ equity: PRICE, unbalanced: 0 })
      expect((await harness.verify(batchId)).differences).toBe(0)
    }, 120_000)

    it.each([
      ['activity', 'activityId', 'BA'],
      ['customer', 'bookerProfileId', 'L'],
    ])(
      'verify sees a future booking on another %s',
      async (_, field, other) => {
        const centre = await freshCentre(db)
        const { batchId } = await commitSecond(centre, [{ ...FUTURE, id: 'O', resource_id: 'K5' }, FUTURE])
        expect((await harness.verify(batchId)).differences).toBe(0)
        const wrong =
          field === 'activityId'
            ? await onCentre(centre, async (tx) => {
                const row = await tx.activity.findFirstOrThrow({ where: { centreId: centre.id, name: 'Badminton' } })
                return row.id
              })
            : (await profileOf(db, centre.id, other)).id
        const { id } = await bookingOf(db, centre.id, 'F')
        await onCentre(centre, (tx) => tx.booking.update({ where: { id }, data: { [field]: wrong } }))

        const { lines, differences } = await harness.verify(batchId)

        expect(differences).toBeGreaterThan(0)
        expect(lines.filter((line) => line.difference !== 0).map((line) => line.check)).toContain('future_bookings')
      },
      120_000,
    )

    it('verify follows a merge: the survivor is the same customer', async () => {
      const centre = await freshCentre(db)
      const { batchId } = await commitSecond(centre, [FUTURE])
      const duplicate = await profileOf(db, centre.id, 'K')
      const survivor = await profileOf(db, centre.id, 'L')
      await onCentre(centre, async (tx) => {
        await tx.booking.updateMany({
          where: { bookerProfileId: duplicate.id },
          data: { bookerProfileId: survivor.id },
        })
        await tx.externalRef.updateMany({
          where: { entityType: 'customer_profile', entityId: duplicate.id },
          data: { entityId: survivor.id },
        })
      })

      expect((await harness.verify(batchId)).differences).toBe(0)
    }, 120_000)
  })

  describe('an order we already hold (review M1)', () => {
    const PEOPLE = customersCsv(
      { id: 'K', first_name: 'Jana', last_name: 'Modelová' },
      { id: 'L', first_name: 'Lea', last_name: 'Jiná' },
    )
    const files = (rows: readonly Readonly<Record<string, string>>[]) => ({
      ...CONFIG,
      customers: PEOPLE,
      bookings: bookingsCsv(...rows),
    })
    const IN_ORDER = { ...FUTURE, order_id: 'O' }
    const SECOND_IN_ORDER = { ...FUTURE, order_id: 'O', id: 'G', resource_id: 'K5' }

    it('a new future booking in a live order of another customer blocks, though only the new row is in this export', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.folder(files([IN_ORDER])))

      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder(files([{ ...SECOND_IN_ORDER, customer_id: 'L' }])),
      )

      expect(report.blockerCount).toBe(1)
      expect((await stagedRows(db, centre.id, batchId)).find((row) => row.external_id === 'G')?.problems).toEqual([
        expect.objectContaining({ code: 'ORDER_OF_TWO_CUSTOMERS', column: 'order_id', severity: 'blocker' }),
      ])
    }, 120_000)

    it('the same customer in that order is fine, and it lands on it', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.folder(files([IN_ORDER])))

      await harness.commitFolder(centre, harness.folder(files([SECOND_IN_ORDER])))

      expect((await bookingOf(db, centre.id, 'G')).orderId).toBe((await bookingOf(db, centre.id, 'F')).orderId)
    }, 120_000)

    it('a customer known only by a ref still counts: this export does not name the customers', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.folder(files([])))

      const { report } = await harness.prepare(
        centre,
        harness.folder({
          ...CONFIG,
          customers: customersCsv({ id: 'Z', first_name: 'Zoe', last_name: 'Třetí' }),
          bookings: bookingsCsv(IN_ORDER, { ...SECOND_IN_ORDER, customer_id: 'L' }),
        }),
      )

      expect(report.blockerCount).toBe(2)
    }, 120_000)

    it('a past booking may stay in another customer order: it owes nothing', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.folder(files([IN_ORDER])))
      const past = {
        ...SECOND_IN_ORDER,
        customer_id: 'L',
        status: 'played',
        starts_at: '2030-03-10T10:00',
        ends_at: '2030-03-10T11:00',
      }

      const { report } = await harness.prepare(centre, harness.folder(files([past])))

      expect(report.blockerCount).toBe(0)
    }, 120_000)
  })

  describe('a booking the source brought back (review M2)', () => {
    const CANCELLED = { ...FUTURE, id: 'Z', status: 'cancelled', paid_amount: '300.00' }

    it.each([
      ['paid', '300.00'],
      ['unpaid', '0.00'],
    ])(
      'history that is upcoming again, %s, blocks: it can never follow, and a future booking is never dropped',
      async (_, paid) => {
        const centre = await freshCentre(db)
        await load(centre, [CANCELLED])
        expect((await bookingOf(db, centre.id, 'Z')).origin).toBe('imported_history')

        const { batchId, report } = await harness.prepare(
          centre,
          harness.remember(
            folderOf(
              { ...CONFIG, bookings: bookingsCsv({ ...CANCELLED, status: 'upcoming', paid_amount: paid }) },
              { cutoverAt: CUTOVER, fullExport: false },
            ),
          ),
        )

        expect(report.blockerCount).toBe(1)
        const row = (await stagedRows(db, centre.id, batchId)).find((staged) => staged.external_id === 'Z')
        expect(row?.problems).toEqual([expect.objectContaining({ code: 'HISTORY_BECAME_FUTURE', severity: 'blocker' })])
        expect(row?.plan).toBeNull()
      },
      120_000,
    )

    it('the way out the message gives: the old row stays, and the booking comes as a new row under a new id', async () => {
      const centre = await freshCentre(db)
      await load(centre, [CANCELLED])

      const { batchId, report } = await load(centre, [CANCELLED, { ...FUTURE, id: 'Z2', paid_amount: '300.00' }])

      expect(report.blockerCount).toBe(0)
      expect((await bookingOf(db, centre.id, 'Z2')).status).toBe('confirmed_paid')
      expect(await equity(centre)).toEqual({ equity: PRICE, unbalanced: 0 })
      expect((await harness.verify(batchId)).differences).toBe(0)
    }, 120_000)

    it('history changed in any other way stays a warning', async () => {
      const centre = await freshCentre(db)
      await load(centre, [CANCELLED])

      const { batchId, report } = await load(centre, [{ ...CANCELLED, amount: '999.00', paid_amount: '0.00' }])

      expect(report.blockerCount).toBe(0)
      expect((await stagedRows(db, centre.id, batchId)).find((row) => row.external_id === 'Z')?.problems).toEqual([
        expect.objectContaining({ code: 'HISTORY_CHANGED_KEPT', severity: 'warning' }),
      ])
    }, 120_000)
  })

  describe('deletion inference', () => {
    const OTHER = { ...FUTURE, id: 'G', resource_id: 'K5' }

    it('under fullExport a future booking the source no longer has is cancelled, no mail, nothing owed, once', async () => {
      const centre = await freshCentre(db)
      await load(centre, [FUTURE, OTHER])

      const { result } = await load(centre, [OTHER], true)

      const after = await bookingOf(db, centre.id, 'F')
      expect(after).toMatchObject({ status: 'cancelled', origin: 'imported', version: 0 })
      expect(after.order.status).toBe('cancelled')
      expect(after.events.at(-1)).toMatchObject({
        kind: 'status_changed',
        fromStatus: 'confirmed_unpaid',
        toStatus: 'cancelled',
        actorKind: 'import',
        limitStrike: false,
      })
      expect(await money(centre, after.id)).toEqual([
        ['order_charge', 'import', PRICE],
        ['imported_settlement', 'import', -10_000],
        ['order_adjustment', 'import', 10_000 - PRICE],
      ])
      expect(result.steps.find(({ file }) => file === 'bookings')?.updated).toBeGreaterThan(0)
      expect(await outboxOf(centre)).toBe(0)
      expect((await bookingOf(db, centre.id, 'G')).status).toBe('confirmed_unpaid')

      expect(writesOf((await load(centre, [OTHER], true)).result)).toBe(0)
    }, 120_000)

    it('a partial export infers nothing', async () => {
      const centre = await freshCentre(db)
      await load(centre, [FUTURE, OTHER])

      await load(centre, [OTHER], false)

      expect((await bookingOf(db, centre.id, 'F')).status).toBe('confirmed_unpaid')
    }, 120_000)

    it('neither a touched booking nor one that was played is cancelled by inference', async () => {
      const centre = await freshCentre(db)
      const played = {
        ...FUTURE,
        id: 'H',
        status: 'played',
        starts_at: '2030-03-10T10:00',
        ends_at: '2030-03-10T11:00',
      }
      await load(centre, [FUTURE, OTHER, played])
      const first = await bookingOf(db, centre.id, 'F')
      await onCentre(centre, (tx) => tx.booking.update({ where: { id: first.id }, data: { version: 1 } }))

      await load(centre, [OTHER], true)

      expect((await bookingOf(db, centre.id, 'F')).status).toBe('confirmed_unpaid')
      expect((await bookingOf(db, centre.id, 'H')).status).toBe('completed')
    }, 120_000)
  })
})
