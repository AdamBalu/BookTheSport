import { INestApplicationContext } from '@nestjs/common'

import { seedDefaultBookingRules } from '../../prisma/seed/booking.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { addDays, LocalDate } from '../../src/catalogue/availability/local-time'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CreditService } from '../../src/sales/credit/credit.service'
import { CreditCronModule } from '../../src/sales/credit/cron/credit-cron.module'
import { CreditExpiryTask } from '../../src/sales/credit/cron/credit-expiry.task'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestTaskContext } from '../create-app'
import { jihAt, ownerBooking } from '../utils/booking.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { clearCentreLedger } from '../utils/ledger.utils'
import {
  anchorFor,
  clearCredit,
  plantAnonymised,
  plantCredit,
  plantWarning,
  RULE_MONTHS,
  warningKey,
} from './credit-fixtures'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const JANA = PEOPLE_IDS.jihCustomer
const TRUSTED = PEOPLE_IDS.jihTrusted
const WATCH = PEOPLE_IDS.jihWatch
/** A desk profile with no e-mail. */
const WALK_IN = PEOPLE_IDS.walkIn
const SEVER_CUSTOMER = PEOPLE_IDS.severCustomer

/** 12:00 in Prague. */
const TODAY: LocalDate = '2027-06-15'
const NOW = jihAt(TODAY, '12:00')
const day = (offset: number): LocalDate => addDays(TODAY, offset)
const sentDaysAgo = (days: number) => ({ status: 'sent' as const, sentAt: jihAt(day(0 - days), '09:00') })

/** CRD-5, credit design §2.8: no money lapses without a warning really sent, at least 30 days ago, for this very date. */
describe('CreditExpiryTask', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let task: CreditExpiryTask

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const setRule = (creditExpiryMonths: number | null, centreId: string = JIH) =>
    inCentre(db, centreId, (tx) => tx.centreSettings.update({ where: { centreId }, data: { creditExpiryMonths } }))
  const plant = (profileId: string, amountMinor: number, occurredAt: Date, centreId: string = JIH) =>
    inCentre(db, centreId, (tx) => plantCredit(tx, profileId, amountMinor, occurredAt))
  const keys = (centreId: string = JIH) =>
    inCentre(db, centreId, async (tx) => {
      const rows = await tx.notificationOutbox.findMany({
        where: { centreId },
        select: { dedupeKey: true },
        orderBy: { dedupeKey: 'asc' },
      })
      return rows.map(({ dedupeKey }) => dedupeKey)
    })
  const balance = (profileId: string, centreId: string = JIH) =>
    inCentre(db, centreId, (tx) => context.get(CreditService).balance(tx, profileId))
  /** The credit account's side of every `credit_expiry`, with who posted it. */
  const expiries = (profileId: string) =>
    onJih(async (tx) => {
      const rows = await tx.ledgerEntry.findMany({
        where: { transaction: { kind: 'credit_expiry' }, account: { customerProfileId: profileId } },
        select: { amountMinor: true, transaction: { select: { actorKind: true, occurredAt: true } } },
      })
      return rows.map((row) => ({
        amountMinor: Number(row.amountMinor),
        actorKind: row.transaction.actorKind,
        occurredAt: row.transaction.occurredAt,
      }))
    })
  const POSTED = (amountMinor: number) => [{ amountMinor, actorKind: 'system', occurredAt: NOW }]

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(CreditCronModule))
    await seedCentres(db)
    await seedDefaultBookingRules(db)
    await seedIdentities(db)
    await seedCatalogue(db)
    task = context.get(CreditExpiryTask)
  })

  beforeEach(async () => {
    await setRule(RULE_MONTHS)
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    for (const centreId of [JIH, SEVER])
      await inCentre(db, centreId, async (tx) => {
        await tx.notificationOutbox.deleteMany({ where: { centreId } })
        await clearCentreLedger(tx, centreId)
        await tx.attendance.deleteMany({ where: { centreId } })
        await tx.bookingEvent.deleteMany({ where: { centreId } })
        await tx.orderLine.deleteMany({ where: { centreId } })
        await tx.booking.deleteMany({ where: { centreId } })
        await tx.order.deleteMany({ where: { centreId } })
        await clearCredit(tx, centreId)
        await tx.customerProfile.updateMany({
          where: { centreId, id: WALK_IN },
          data: { mergedIntoId: null, mergedAt: null, emailNormalized: null },
        })
      })
    await setRule(null, SEVER)
    await inCentre(db, JIH, (tx) =>
      tx.centre.update({ where: { id: JIH }, data: { status: 'active', suspendedAt: null } }),
    )
  })

  afterAll(async () => {
    await context.close()
  })

  describe('the warning', () => {
    it('is written 30 days before the date, with its key and payload, and only once', async () => {
      await plant(JANA, 50_000, anchorFor(day(30)))

      await task.run(NOW)
      await task.run(NOW)

      const rows = await onJih((tx) => tx.notificationOutbox.findMany({ where: { centreId: JIH } }))
      expect(rows).toEqual([
        expect.objectContaining({
          kind: 'credit_expiry_warning',
          recipientProfileId: JANA,
          language: 'cs',
          status: 'pending',
          dedupeKey: warningKey(JANA, day(30)),
          payload: { expiresOn: day(30), balanceMinor: 50_000 },
          sendAfter: NOW,
        }),
      ])
      expect(await expiries(JANA)).toEqual([])
    })

    it('is not written 31 days before', async () => {
      await plant(JANA, 50_000, anchorFor(day(31)))

      await task.run(NOW)

      expect(await keys()).toEqual([])
    })

    it('reads the date in centre time: 00:30 in Prague on the 1st is the 1st, though it is the 31st in UTC', async () => {
      await plant(JANA, 50_000, new Date('2026-06-30T22:30:00.000Z'))

      await task.run(new Date('2027-06-15T10:00:00.000Z'))

      expect(await keys()).toEqual([warningKey(JANA, '2027-07-01')])
    })
  })

  describe('the money', () => {
    it('lapses, whole and zero-sum, on a warning sent at least 30 days ago, and a second run does nothing', async () => {
      await plant(JANA, 50_000, anchorFor(day(-1)))
      await plantWarning(db, JIH, JANA, day(-1), sentDaysAgo(31))

      await task.run(NOW)
      await task.run(NOW)

      expect(await expiries(JANA)).toEqual(POSTED(50_000))
      expect(await balance(JANA)).toBe(0)
      const breakage = await onJih((tx) =>
        tx.ledgerEntry.aggregate({
          where: { account: { centreId: JIH, kind: 'credit_breakage' } },
          _sum: { amountMinor: true },
        }),
      )
      expect(breakage._sum.amountMinor).toBe(-50_000n)
    })

    it('lapses on exactly 30 days', async () => {
      await plant(JANA, 50_000, anchorFor(day(-1)))
      await plantWarning(db, JIH, JANA, day(-1), sentDaysAgo(30))

      await task.run(NOW)

      expect(await balance(JANA)).toBe(0)
    })

    it.each([
      ['pending', { status: 'pending' as const }],
      ['failed', { status: 'failed' as const, outcome: 'rejected' as const }],
      ['skipped', { status: 'skipped' as const, outcome: 'too_late' as const }],
      ['sent 29 days ago', sentDaysAgo(29)],
    ])('stays with a warning %s', async (_name, state) => {
      await plant(JANA, 50_000, anchorFor(day(-1)))
      await plantWarning(db, JIH, JANA, day(-1), state)

      await task.run(NOW)

      expect(await expiries(JANA)).toEqual([])
      expect(await keys()).toEqual([warningKey(JANA, day(-1))])
    })

    it('counts the 30 days from the centre-local day the warning went out', async () => {
      await plant(JANA, 50_000, anchorFor(day(-1)))
      // 00:30 in Prague on the day 29 days ago, though the UTC date is the day before.
      await plantWarning(db, JIH, JANA, day(-1), {
        status: 'sent',
        sentAt: new Date(`${day(-30)}T22:30:00.000Z`),
      })

      await task.run(NOW)

      expect(await expiries(JANA)).toEqual([])
    })

    it('stays on the last day itself: it lapses at the end of that day', async () => {
      await plant(JANA, 50_000, anchorFor(day(0)))
      await plantWarning(db, JIH, JANA, day(0), sentDaysAgo(40))

      await task.run(NOW)

      expect(await expiries(JANA)).toEqual([])
    })

    it('takes what is available and leaves a live reservation, whose residue lapses at the next pass', async () => {
      await plant(JANA, 50_000, anchorFor(day(-1)))
      await plantWarning(db, JIH, JANA, day(-1), sentDaysAgo(31))
      const account = await onJih((tx) =>
        tx.paymentGatewayAccount.create({
          data: {
            centreId: JIH,
            provider: 'comgate',
            merchantId: 'expiry-merchant',
            secretCiphertext: Buffer.from('not-a-secret'),
            keyRef: 'expiry-key',
          },
          select: { id: true },
        }),
      )
      const payment = await onJih((tx) =>
        tx.payment.create({
          data: {
            centreId: JIH,
            customerProfileId: JANA,
            gatewayAccountId: account.id,
            provider: 'comgate',
            tender: 'gateway',
            status: 'pending',
            amountMinor: 100,
            currency: 'CZK',
            creditReservedMinor: 20_000,
            createdAt: NOW,
          },
          select: { id: true },
        }),
      )

      await task.run(NOW)

      expect(await expiries(JANA)).toEqual(POSTED(30_000))
      expect(await balance(JANA)).toBe(20_000)

      await onJih((tx) => tx.payment.update({ where: { id: payment.id }, data: { status: 'failed' } }))
      await task.run(NOW)

      expect(await balance(JANA)).toBe(0)
      await onJih(async (tx) => {
        await tx.payment.delete({ where: { id: payment.id } })
        await tx.paymentGatewayAccount.delete({ where: { id: account.id } })
      })
    })
  })

  describe('a date that moved', () => {
    const OLD = day(-1)

    /** The old warning stands, sent long ago, and something new has happened since. */
    const expectKeptAlive = async () => {
      await task.run(NOW)

      expect(await expiries(JANA)).toEqual([])
      expect(await balance(JANA)).toBe(50_000)
      expect(await keys()).toEqual([warningKey(JANA, OLD)])
    }

    beforeEach(async () => {
      await plant(JANA, 50_000, anchorFor(OLD))
      await plantWarning(db, JIH, JANA, OLD, sentDaysAgo(31))
    })

    const booking = (profileId: string, startsAt: Date, status: 'completed' | 'confirmed_unpaid') =>
      onJih((tx) =>
        ownerBooking(tx, {
          centreId: JIH,
          profileId,
          activityId: CATALOGUE_IDS.activities.squash,
          resourceId: CATALOGUE_IDS.resources.squashKurt4,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 3_600_000),
          status,
        }),
      )

    it('by a visit', async () => {
      await booking(JANA, jihAt(day(-10), '10:00'), 'completed')
      await expectKeptAlive()
    })

    it('by an attendance', async () => {
      await onJih(async (tx) => {
        const person = await tx.person.findFirstOrThrow({ where: { centreId: JIH, customerProfileId: JANA } })
        await tx.attendance.create({
          data: {
            centreId: JIH,
            personId: person.id,
            day: new Date(`${day(-10)}T00:00:00.000Z`),
            // Not about a booking (that case is above): an attendance with none is an entry or, as here, an import.
            method: 'imported',
            checkedInAt: jihAt(day(-10), '10:00'),
          },
        })
      })
      await expectKeptAlive()
    })

    it('by a top-up', async () => {
      await plant(JANA, 1, jihAt(day(-3), '10:00'))
      await task.run(NOW)

      expect(await expiries(JANA)).toEqual([])
      expect(await balance(JANA)).toBe(50_001)
    })

    it('by a future booking', async () => {
      await booking(JANA, jihAt(day(5), '10:00'), 'confirmed_unpaid')
      await expectKeptAlive()
    })

    it("by a merged duplicate's booking", async () => {
      await onJih((tx) =>
        tx.customerProfile.update({ where: { id: WALK_IN }, data: { mergedIntoId: JANA, mergedAt: NOW } }),
      )
      await booking(WALK_IN, jihAt(day(-10), '10:00'), 'completed')
      await expectKeptAlive()
    })
  })

  describe('a date that moved and fell back (§2.8: the old warning no longer proves anything)', () => {
    /** The date the first warning was for: three days ago, and it went out 30 days before that. */
    const FIRST = day(-3)
    const WARNED = { status: 'sent' as const, sentAt: jihAt(day(-33), '09:00') }
    const BACK_AT = jihAt(day(0), '09:00')
    const planted = () =>
      onJih((tx) =>
        ownerBooking(tx, {
          centreId: JIH,
          profileId: JANA,
          activityId: CATALOGUE_IDS.activities.squash,
          resourceId: CATALOGUE_IDS.resources.squashKurt4,
          startsAt: jihAt(day(17), '10:00'),
          endsAt: jihAt(day(17), '11:00'),
          status: 'confirmed_unpaid',
          createdAt: jihAt(day(-8), '09:00'),
        }),
      )
    const warned = async () => {
      await plant(JANA, 50_000, anchorFor(FIRST))
      await plantWarning(db, JIH, JANA, FIRST, WARNED)
    }
    const setBooking = (id: string, data: { status: 'cancelled' | 'no_show' | 'expired'; updatedAt: Date }) =>
      onJih((tx) => tx.booking.update({ where: { id }, data }))
    const markSent = (key: string, sentAt: Date) =>
      onJih((tx) =>
        tx.notificationOutbox.updateMany({
          where: { centreId: JIH, dedupeKey: key },
          data: { status: 'sent', sentAt },
        }),
      )

    it.each([
      ['cancelled', 'cancelled' as const],
      ['a no-show', 'no_show' as const],
    ])('a booking %s: no lapse on the old warning, a fresh one, and a fresh 30 days', async (_name, status) => {
      await warned()
      const { bookingId } = await planted()
      await task.run(jihAt(day(-8), '12:00'))
      expect(await keys()).toEqual([warningKey(JANA, FIRST)])
      await setBooking(bookingId, { status, updatedAt: BACK_AT })

      await task.run(NOW)
      await task.run(NOW)

      expect(await expiries(JANA)).toEqual([])
      const fresh = `${warningKey(JANA, FIRST)}:${String(BACK_AT.getTime())}`
      expect(await keys()).toEqual([warningKey(JANA, FIRST), fresh])

      await markSent(fresh, NOW)
      await task.run(jihAt(day(29), '12:00'))
      expect(await balance(JANA)).toBe(50_000)
      await task.run(jihAt(day(30), '12:00'))
      expect(await balance(JANA)).toBe(0)
    })

    it('a rule changed and changed back: a fresh warning, and the money stays', async () => {
      await warned()
      await inCentre(db, JIH, (tx) =>
        tx.centreSettings.update({ where: { centreId: JIH }, data: { creditExpiryChangedAt: BACK_AT } }),
      )

      await task.run(NOW)

      expect(await expiries(JANA)).toEqual([])
      expect(await keys()).toEqual([warningKey(JANA, FIRST), `${warningKey(JANA, FIRST)}:${String(BACK_AT.getTime())}`])
      await inCentre(db, JIH, (tx) =>
        tx.centreSettings.update({ where: { centreId: JIH }, data: { creditExpiryChangedAt: null } }),
      )
    })

    it('a warning that ended stale while the date stood elsewhere does not block the fresh one', async () => {
      await plant(JANA, 50_000, anchorFor(FIRST))
      await plantWarning(db, JIH, JANA, FIRST, { status: 'skipped', outcome: 'stale' })
      const { bookingId } = await planted()
      // After the row was written, whatever the wall clock of this run says.
      const after = new Date(Date.now() + 60_000)
      await setBooking(bookingId, { status: 'cancelled', updatedAt: after })

      await task.run(NOW)

      expect(await keys()).toEqual([warningKey(JANA, FIRST), `${warningKey(JANA, FIRST)}:${String(after.getTime())}`])
      expect(await expiries(JANA)).toEqual([])
    })

    it('nothing moved: the warning stands and the money lapses, past bookings and a rule change before it aside', async () => {
      await warned()
      const { bookingId } = await planted()
      await setBooking(bookingId, { status: 'cancelled', updatedAt: jihAt(day(-40), '09:00') })
      await inCentre(db, JIH, (tx) =>
        tx.centreSettings.update({
          where: { centreId: JIH },
          data: { creditExpiryChangedAt: jihAt(day(-40), '09:00') },
        }),
      )

      await task.run(NOW)

      expect(await expiries(JANA)).toEqual(POSTED(50_000))
      expect(await keys()).toEqual([warningKey(JANA, FIRST)])
      await inCentre(db, JIH, (tx) =>
        tx.centreSettings.update({ where: { centreId: JIH }, data: { creditExpiryChangedAt: null } }),
      )
    })

    it('a hold that never confirmed moved nothing: it voids no warning', async () => {
      await warned()
      const { bookingId } = await planted()
      await setBooking(bookingId, { status: 'expired', updatedAt: BACK_AT })

      await task.run(NOW)

      expect(await expiries(JANA)).toEqual(POSTED(50_000))
    })
  })

  describe('a rule', () => {
    it('switched on gives the 30 days: the warning first, the money only 30 days after it was sent', async () => {
      await setRule(null)
      await plant(JANA, 50_000, anchorFor(day(-200)))
      await task.run(NOW)
      expect(await keys()).toEqual([])

      await setRule(RULE_MONTHS)
      await task.run(NOW)

      expect(await keys()).toEqual([warningKey(JANA, day(-200))])
      expect(await expiries(JANA)).toEqual([])

      await onJih((tx) =>
        tx.notificationOutbox.updateMany({ where: { centreId: JIH }, data: { status: 'sent', sentAt: NOW } }),
      )
      await task.run(new Date(NOW.getTime() + 29 * 86_400_000))
      expect(await balance(JANA)).toBe(50_000)

      await task.run(new Date(NOW.getTime() + 30 * 86_400_000))
      expect(await balance(JANA)).toBe(0)
    })

    it('shortened gives the 30 days too: the warning for the old date proves nothing about the new one', async () => {
      const anchor = anchorFor(day(-1))
      await plant(JANA, 50_000, anchor)
      await plantWarning(db, JIH, JANA, day(-1), sentDaysAgo(31))
      await setRule(3)

      await task.run(NOW)

      expect(await expiries(JANA)).toEqual([])
      expect(await keys()).toEqual([warningKey(JANA, '2026-09-14'), warningKey(JANA, day(-1))].sort())
    })

    it('null does nothing, even to a balance long past and warned', async () => {
      await plant(JANA, 50_000, anchorFor(day(-1)))
      await plantWarning(db, JIH, JANA, day(-1), sentDaysAgo(31))
      await setRule(null)

      await task.run(NOW)

      expect(await expiries(JANA)).toEqual([])
    })
  })

  describe('who is left alone', () => {
    it('a profile with no e-mail, never', async () => {
      await plant(WALK_IN, 50_000, anchorFor(day(-400)))

      await task.run(NOW)

      expect(await keys()).toEqual([])
      expect(await balance(WALK_IN)).toBe(50_000)
    })

    it('an anonymised profile', async () => {
      const anonymised = await onJih((tx) => plantAnonymised(tx, JIH, NOW))
      await plant(anonymised, 50_000, anchorFor(day(-1)))
      await plantWarning(db, JIH, anonymised, day(-1), sentDaysAgo(31))

      await task.run(NOW)

      expect(await expiries(anonymised)).toEqual([])
      await onJih((tx) => clearCredit(tx, JIH))
      await onJih((tx) => tx.notificationOutbox.deleteMany({ where: { centreId: JIH } }))
      await onJih((tx) => tx.customerProfile.delete({ where: { id: anonymised } }))
    })

    it('a profile merged away', async () => {
      await plant(WALK_IN, 50_000, anchorFor(day(10)))
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: WALK_IN },
          data: { mergedIntoId: JANA, mergedAt: NOW, emailNormalized: 'merged@example.test' },
        }),
      )

      await task.run(NOW)

      expect(await keys()).toEqual([])
    })

    it('a suspended centre', async () => {
      await plant(JANA, 50_000, anchorFor(day(10)))
      await onJih((tx) => tx.centre.update({ where: { id: JIH }, data: { status: 'suspended', suspendedAt: NOW } }))

      await task.run(NOW)

      expect(await keys()).toEqual([])
    })
  })

  describe('the walk', () => {
    it('acts at most the limit per run, and the next run walks on to the rest', async () => {
      for (const profileId of [JANA, TRUSTED, WATCH]) await plant(profileId, 50_000, anchorFor(day(10)))

      await task.run(NOW, 2)
      expect(await keys()).toHaveLength(2)

      await task.run(NOW, 2)
      expect(await keys()).toHaveLength(3)
    })

    it('counts warnings and lapses together', async () => {
      await plant(JANA, 50_000, anchorFor(day(-1)))
      await plantWarning(db, JIH, JANA, day(-1), sentDaysAgo(31))
      await plant(TRUSTED, 50_000, anchorFor(day(10)))
      await plant(WATCH, 50_000, anchorFor(day(10)))

      await task.run(NOW, 1)

      const acted = (await keys()).length - 1 + (await expiries(JANA)).length
      expect(acted).toBe(1)
    })

    it('logs a failing centre by id, runs the others and fails at the end', async () => {
      await setRule(RULE_MONTHS, SEVER)
      await plant(JANA, 50_000, anchorFor(day(10)))
      await plant(SEVER_CUSTOMER, 50_000, anchorFor(day(10)), SEVER)
      const tenantDb = context.get(TenantDb)
      const run = tenantDb.run.bind(tenantDb)
      jest
        .spyOn(tenantDb, 'run')
        .mockImplementation(((centreId: string, fn: never) =>
          centreId === JIH ? Promise.reject(new TypeError('no')) : run(centreId, fn)) as typeof tenantDb.run)
      const error = jest.spyOn(context.get(CustomLogger), 'error')

      await expect(task.run(NOW)).rejects.toThrow('Credit expiry failed in 1 centre(s).')

      expect(error).toHaveBeenCalledWith({
        message: 'Credit expiry of a centre could not be processed',
        code: 'CREDIT_EXPIRY_FAILED',
        centreId: JIH,
        reason: 'TypeError',
      })
      expect(await keys()).toEqual([])
      expect(await keys(SEVER)).toEqual([warningKey(SEVER_CUSTOMER, day(10))])
    })
  })
})
