import { INestApplication, INestApplicationContext } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { ClsService } from 'nestjs-cls'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { GroupJoinRule, GroupMembershipSource, GroupValidityKind, NotificationKind } from '../../generated/prisma'
import { seedDefaultBookingRules } from '../../prisma/seed/booking.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { BOOKINGS_PATH, ORDERS_PATH } from '../../src/booking/config'
import { BookingCronModule } from '../../src/booking/cron/booking-cron.module'
import { BookingRemindersTask } from '../../src/booking/cron/booking-reminders.task'
import { addDays, fromLocalDate, LocalDate } from '../../src/catalogue/availability/local-time'
import { CUSTOMERS_TAG, ME_TAG } from '../../src/customer/config'
import { CustomerCronModule } from '../../src/customer/cron/customer-cron.module'
import { StudentStatusExpiryTask } from '../../src/customer/cron/student-status-expiry.task'
import { ERASURE_PREVIEW_PATH, ME_DATA_EXPORT_PATH, ME_ERASURE_PREVIEW_PATH } from '../../src/customer-data/config'
import { CustomLogger } from '../../src/logging/logger.service'
import { MAIL_STOPS_WHEN_OFF } from '../../src/notifications/mail-stops'
import {
  COMGATE_NOTIFY_PATH,
  ME_PATH,
  MY_PRODUCT_ORDERS_PATH,
  ORDER_PAY_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFUNDS_PATH,
  PAYMENTS_PATH,
} from '../../src/payments/config'
import { PaymentsCronModule } from '../../src/payments/cron/payments-cron.module'
import { PaymentsWorkTask } from '../../src/payments/cron/payments-work.task'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ProductsWorkTask } from '../../src/products/cron/products-work.task'
import { VoucherIssuer } from '../../src/products/vouchers/voucher-issuer.service'
import { CreditService } from '../../src/sales/credit/credit.service'
import { CreditCronModule } from '../../src/sales/credit/cron/credit-cron.module'
import { CreditExpiryTask } from '../../src/sales/credit/cron/credit-expiry.task'
import { CentreModuleColumns, moduleColumnsOf } from '../../src/tenancy/centre-modules'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestTaskContext } from '../create-app'
import { moneyRows } from '../customer-data/money-fixtures'
import { productRows } from '../customer-data/product-fixtures'
import { anonymiseTaskOf, monthsBefore } from '../customer-data/retention-fixtures'
import { cardBooking, createCardTestApp, deskProfile, plusHours } from '../customer-desk/card-fixtures'
import { jihStaffId } from '../customer-desk/desk-fixtures'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { DocumentHarness, documentHarness } from '../payments/document-fixtures'
import { saleFixtures } from '../products/sale-fixtures'
import { tenderFixtures } from '../products/tender-fixtures'
import { anchorFor, plantCredit, plantWarning, RULE_MONTHS, warningKey } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, ownerBooking } from '../utils/booking.utils'
import { ALL_MODULES_ON, centreUrl, inCentre, OwnerTx, setCentreModules } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, court, freeTheCourts } from '../utils/my-bookings.utils'
import {
  clearOutbox,
  queueRows,
  rowState,
  STUB_CONTENT,
  STUB_SUBJECT,
  WorkerHarness,
  workerHarness,
} from '../utils/notifications.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const JANA = PEOPLE_IDS.jihCustomer
const MINUTE = 60_000
const HOUR = 60 * MINUTE

const ALL_ON = moduleColumnsOf(ALL_MODULES_ON)
/** As much as the two rules let be off. Rule 1 keeps one of Rezervace and Permanentky; rule 2 takes Benefit cards along. */
const ONLY_PASSES: CentreModuleColumns = {
  moduleReservations: false,
  modulePasses: true,
  moduleVouchers: false,
  moduleCredit: false,
  moduleOnlinePayments: false,
  moduleStudentStatus: false,
  moduleBenefitCards: false,
  moduleCheckIn: false,
}
const ONLY_RESERVATIONS: CentreModuleColumns = { ...ONLY_PASSES, moduleReservations: true, modulePasses: false }

const setFlags = (db: ExtendedPrismaClient, id: string, flags: Partial<CentreModuleColumns>) =>
  db.centre.update({ where: { id }, data: flags })

/** Centre modules design §8: only reminders stop with a module. A job never asks the set about money or erasure. */
describe('Switched-off modules in the background', () => {
  describe('BookingRemindersTask', () => {
    const NOW = new Date('2026-11-10T09:00:00.000Z')
    let context: INestApplicationContext
    let db: ExtendedPrismaClient
    let task: BookingRemindersTask

    const reminders = () =>
      inCentre(db, JIH, (tx) =>
        tx.notificationOutbox.count({ where: { centreId: JIH, kind: NotificationKind.booking_reminder } }),
      )

    beforeAll(async () => {
      ;({ context, db } = await createTestTaskContext(BookingCronModule))
      await seedCentres(db)
      await seedIdentities(db)
      await seedCatalogue(db)
      await seedDefaultBookingRules(db)
      task = context.get(BookingRemindersTask)
      const startsAt = new Date(NOW.getTime() + 5 * HOUR)
      await inCentre(db, JIH, (tx) =>
        ownerBooking(tx, {
          centreId: JIH,
          profileId: JANA,
          activityId: CATALOGUE_IDS.activities.squash,
          resourceId: court(1),
          startsAt,
          endsAt: new Date(startsAt.getTime() + HOUR),
          status: 'confirmed_unpaid',
          holdExpiresAt: null,
          createdAt: new Date(NOW.getTime() - 30 * 24 * HOUR),
        }),
      )
    })

    afterAll(async () => {
      await context.close()
    })

    it('writes no row with Rezervace off, and the row once it is on again', async () => {
      await setFlags(db, JIH, ONLY_PASSES)
      await task.run(NOW)
      expect(await reminders()).toBe(0)

      await setFlags(db, JIH, ONLY_RESERVATIONS)
      await task.run(NOW)
      expect(await reminders()).toBe(1)
    })
  })

  describe('StudentStatusExpiryTask', () => {
    const NOW = new Date('2026-10-31T09:00:00.000Z')
    const D14 = addDays('2026-10-31', 14)
    const JIH_GROUP = 'd0000000-0000-4000-8000-000000000001'
    const SEVER_GROUP = 'd0000000-0000-4000-8000-000000000002'
    const SEVER_PROFILE = PEOPLE_IDS.severCustomer
    let context: INestApplicationContext
    let db: ExtendedPrismaClient
    let task: StudentStatusExpiryTask

    const plant = (centreId: string, groupId: string, customerProfileId: string) =>
      inCentre(db, centreId, async (tx) => {
        await tx.customerGroup.create({
          data: {
            id: groupId,
            centreId,
            name: 'Studenti',
            sortOrder: 1,
            joinRule: GroupJoinRule.desk_verified,
            validityKind: GroupValidityKind.document,
          },
        })
        await tx.customerGroupMembership.create({
          data: {
            centreId,
            groupId,
            customerProfileId,
            source: GroupMembershipSource.desk_verified,
            validFrom: fromLocalDate(addDays('2026-10-31', -100)),
            validUntil: fromLocalDate(D14),
          },
        })
      })
    const queued = (centreId: string) =>
      inCentre(db, centreId, (tx) =>
        tx.notificationOutbox.count({ where: { centreId, kind: NotificationKind.student_status_expiry } }),
      )

    beforeAll(async () => {
      ;({ context, db } = await createTestTaskContext(CustomerCronModule))
      await seedCentres(db)
      await seedIdentities(db)
      await plant(JIH, JIH_GROUP, JANA)
      await plant(SEVER, SEVER_GROUP, SEVER_PROFILE)
      task = context.get(StudentStatusExpiryTask)
    })

    afterAll(async () => {
      await context.close()
    })

    it('skips a centre with Studentský status off, the other goes on, and it catches up once on', async () => {
      await setFlags(db, JIH, { moduleStudentStatus: false })
      await task.run(NOW)
      expect({ jih: await queued(JIH), sever: await queued(SEVER) }).toEqual({ jih: 0, sever: 1 })

      await setFlags(db, JIH, { moduleStudentStatus: true })
      await task.run(NOW)
      expect({ jih: await queued(JIH), sever: await queued(SEVER) }).toEqual({ jih: 1, sever: 1 })
    })
  })

  describe('ProductsWorkTask', () => {
    const NOW = new Date('2026-10-31T09:00:00.000Z')
    let app: INestApplication
    let db: ExtendedPrismaClient
    let task: ProductsWorkTask
    let membershipId: string
    let voucherProductId: string

    const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
    const state = () =>
      onJih(async (tx) => ({
        reminders: await tx.notificationOutbox.count({
          where: { centreId: JIH, kind: NotificationKind.membership_expiry },
        }),
        stamped: (await tx.membership.findUniqueOrThrow({ where: { id: membershipId } })).reminderSentAt,
        unprepared: await tx.giftVoucher.count({
          where: { centreId: JIH, productId: voucherProductId, codeHash: null },
        }),
        attempts: await tx.codeAttempt.count({ where: { centreId: JIH } }),
      }))

    beforeAll(async () => {
      ;({ app, db } = await bookingSpecApp())
      task = new ProductsWorkTask(
        app.get(TransactionHost),
        app.get(TenantDb),
        app.get(VoucherIssuer, { strict: false }),
        app.get(CustomLogger, { strict: false }),
      )
      voucherProductId = (await saleFixtures(app, db).voucher({ validityMonths: 12 })).id
      await onJih(async (tx) => {
        const group = await tx.customerGroup.create({
          data: {
            centreId: JIH,
            name: 'Členové po vypnutí',
            sortOrder: 100,
            joinRule: 'membership',
            validityKind: 'permanent',
            updatedBy: 'seed',
          },
        })
        const product = await tx.product.create({
          data: {
            centreId: JIH,
            kind: 'membership',
            name: 'Členství roční',
            priceMinor: 480_000,
            vatRateBp: 2100,
            periodMonths: 12,
            updatedBy: 'seed',
            grantsGroupId: group.id,
          },
        })
        ;({ id: membershipId } = await tx.membership.create({
          data: {
            centreId: JIH,
            productId: product.id,
            customerProfileId: JANA,
            startsOn: fromLocalDate(addDays('2026-11-07', -364)),
            endsOn: fromLocalDate('2026-11-07'),
          },
        }))
      })
    })

    afterAll(async () => {
      await setCentreModules(app, db, JIH, ALL_ON)
      await app.close()
    })

    it('with Permanentky and Poukazy off: no membership reminder, a pending voucher prepared, attempts pruned', async () => {
      await onJih(async (tx) => {
        await tx.giftVoucher.create({
          data: { centreId: JIH, productId: voucherProductId, faceValueMinor: 100_000, currency: 'CZK' },
        })
        await tx.codeAttempt.create({
          data: { centreId: JIH, ipHash: 'a'.repeat(64), createdAt: new Date(NOW.getTime() - 2 * HOUR) },
        })
      })
      await setCentreModules(app, db, JIH, ONLY_RESERVATIONS)

      await task.run(NOW)

      expect(await state()).toEqual({ reminders: 0, stamped: null, unprepared: 0, attempts: 0 })
    })

    it('on again: the reminder a skipped run left unstamped is written', async () => {
      await setCentreModules(app, db, JIH, ALL_ON)

      await task.run(NOW)

      expect(await state()).toEqual({ reminders: 1, stamped: NOW, unprepared: 0, attempts: 0 })
    })
  })

  describe('NotificationsSendTask', () => {
    const NOW = new Date('2026-11-10T09:00:00.000Z')
    const before = new Date(NOW.getTime() - MINUTE)
    let context: INestApplicationContext
    let db: ExtendedPrismaClient
    let task: WorkerHarness['task']
    let sender: WorkerHarness['sender']
    let load: WorkerHarness['load']

    const queue = async (kind: NotificationKind, centreId: string = JIH) => {
      const recipientProfileId = centreId === JIH ? JANA : PEOPLE_IDS.severCustomer
      const [id] = await queueRows(db, centreId, [{ recipientProfileId, kind, createdAt: before, sendAfter: before }])
      return id
    }

    beforeAll(async () => {
      ;({ context, db, task, sender, load } = await workerHarness(undefined, Object.values(NotificationKind)))
    })

    beforeEach(() => {
      load.mockReset()
      load.mockResolvedValue(STUB_CONTENT)
    })

    afterEach(async () => {
      sender.reset()
      await setFlags(db, JIH, ALL_ON)
      await clearOutbox(db, JIH)
      await clearOutbox(db, SEVER)
    })

    afterAll(async () => {
      await context.close()
    })

    it('stops only the four kinds of the design', () => {
      expect(MAIL_STOPS_WHEN_OFF).toEqual({
        booking_reminder: 'reservations',
        watch_slot_free: 'reservations',
        student_status_expiry: 'studentStatus',
        membership_expiry: 'passes',
      })
    })

    const STOPPING: [NotificationKind, Partial<CentreModuleColumns>, CentreModuleColumns][] = [
      ['booking_reminder', { moduleReservations: false, moduleBenefitCards: false }, ONLY_RESERVATIONS],
      ['watch_slot_free', { moduleReservations: false, moduleBenefitCards: false }, ONLY_RESERVATIONS],
      ['student_status_expiry', { moduleStudentStatus: false }, { ...ONLY_PASSES, moduleStudentStatus: true }],
      ['membership_expiry', { modulePasses: false }, ONLY_PASSES],
    ]

    it.each(STOPPING)('%s with its module off settles skipped / stale, unread and unsent', async (kind, off) => {
      const id = await queue(kind)
      await setFlags(db, JIH, off)

      await task.run(NOW)

      expect(await rowState(db, JIH, id)).toMatchObject({ status: 'skipped', outcome: 'stale', sentAt: null })
      expect(load).not.toHaveBeenCalled()
      expect(sender.sent).toEqual([])
    })

    it.each(STOPPING)('%s goes with its own module on and all the others off', async (kind, _off, on) => {
      const id = await queue(kind)
      await setFlags(db, JIH, on)

      await task.run(NOW)

      expect(await rowState(db, JIH, id)).toMatchObject({ status: 'sent', outcome: null })
      expect(sender.sent.map(({ subject }) => subject)).toEqual([STUB_SUBJECT])
    })

    it.each([
      ['payment_receipt'],
      ['refund_issued'],
      ['booking_cancelled'],
      ['booking_moved'],
      ['credit_expiry_warning'],
    ] as [NotificationKind][])('%s goes whichever core module is left', async (kind) => {
      for (const flags of [ONLY_PASSES, ONLY_RESERVATIONS]) {
        const id = await queue(kind)
        await setFlags(db, JIH, flags)

        await task.run(NOW)

        expect(await rowState(db, JIH, id)).toMatchObject({ status: 'sent', outcome: null })
      }
      expect(sender.sent).toHaveLength(2)
    })

    it('stops a row of the centre that has it off, not of another', async () => {
      const jih = await queue('booking_reminder')
      const sever = await queue('booking_reminder', SEVER)
      await setFlags(db, JIH, ONLY_PASSES)

      await task.run(NOW)

      expect(await rowState(db, JIH, jih)).toMatchObject({ status: 'skipped', outcome: 'stale' })
      expect(await rowState(db, SEVER, sever)).toMatchObject({ status: 'sent' })
    })
  })

  describe('A receipt and a refund through the real sources', () => {
    let h: DocumentHarness

    beforeAll(async () => {
      h = await documentHarness()
    })

    afterAll(async () => {
      await setCentreModules(h.app, h.db, JIH, ALL_ON)
      await h.app.close()
    })

    it('go out with everything off that can be', async () => {
      const paid = await h.paidBooking({ totalMinor: 37000 })
      const receipt = await h.receiptOf(paid.paymentId)
      await h.refund(paid, {
        target: 'original_method',
        tender: 'cash',
        reason: 'customer_request',
        amountMinor: 37000,
      })
      await setCentreModules(h.app, h.db, JIH, ONLY_PASSES)

      await h.render.run(JIH)
      await h.send.run()

      const subjects = h.sender.sent.map(({ subject }) => subject.replaceAll(String.fromCodePoint(0xa0), ' ')).sort()
      expect(subjects).toEqual([`Doklad o platbě ${receipt.number}`, 'Vrácení 370 Kč'])
    })
  })

  describe('Money', () => {
    const NOW = '2026-11-10T09:00:00.000Z'
    const D = '2026-11-12'
    const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
    let app: INestApplication
    let db: ExtendedPrismaClient
    let f: ReturnType<typeof tenderFixtures>
    let slot = 0

    const server = () => app.getHttpServer()
    const url = (path: string) => centreUrl('jih', path)
    const at = (ms: number) => new Date(Date.parse(NOW) + ms)
    const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
    const paymentOf = (id: string) => onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id } }))
    const bookingStatus = async (orderId: string) =>
      (await onJih((tx) => tx.booking.findFirstOrThrow({ where: { orderId } }))).status
    const push = (transId: string) => {
      const paid = comgateFake.pay(transId)
      if (!paid) throw new Error('The fake knows no such payment.')
      return request(server())
        .post(url(`/${COMGATE_NOTIFY_PATH}`))
        .send(comgateFake.notificationOf(paid))
    }

    /** A real start through the api: a held order, on the fake, pending. */
    const started = async () => {
      slot += 1
      const held = await request(server())
        .post(url(`/${BOOKINGS_PATH}`))
        .set(getAuthHeader('test-customer'))
        .send({
          activityId: CATALOGUE_IDS.activities.squash,
          resourceIds: [court(1 + (slot % 5))],
          startsAt: jihAt(D, `${String(7 + slot).padStart(2, '0')}:00`).toISOString(),
          minutes: 60,
        })
        .expect(201)
      const { orderId, price } = held.body as { orderId: string; price: { fingerprint: string } }
      const start = await request(server())
        .post(url(`/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/${ORDER_PAY_PATH}`))
        .set(getAuthHeader('test-customer'))
        .send({ channel: 'all', addOns: [], expectedFingerprint: price.fingerprint, acceptTermsVersion: null })
        .expect(201)
      const { paymentId } = start.body as { paymentId: string }
      const transId = (await paymentOf(paymentId)).providerTransactionId ?? ''
      return { orderId, paymentId, transId }
    }

    beforeAll(async () => {
      ;({ app, db } = await bookingSpecApp({ imports: [PaymentsCronModule] }))
      f = tenderFixtures(app, db)
      await f.completeCompany()
      comgateFake.reset()
      await request(server())
        .put(url(`/${PAYMENT_GATEWAY_PATH}`))
        .set(getAuthHeader('test-centre-admin'))
        .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
        .expect(200)
      await onJih(freeTheCourts)
    })

    beforeEach(() => {
      comgateFake.reset()
      freezeDate(NOW)
    })

    afterEach(async () => {
      jest.useRealTimers()
      await setCentreModules(app, db, JIH, ALL_ON)
      await onJih((tx) =>
        tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } }),
      )
    })

    afterAll(async () => {
      await app.close()
    })

    it('payments-work reconciles a live payment with Online platby off', async () => {
      const { orderId, paymentId, transId } = await started()
      comgateFake.pay(transId)
      await setCentreModules(app, db, JIH, ONLY_PASSES)

      freezeDate(at(3 * MINUTE).toISOString())
      await app.get(PaymentsWorkTask, { strict: false }).run(at(3 * MINUTE))

      expect((await paymentOf(paymentId)).status).toBe('paid')
      expect(await bookingStatus(orderId)).toBe('confirmed_paid')
      expect(await onJih((tx) => tx.billingDocument.findMany({ where: { paymentId } }))).toEqual([
        expect.objectContaining({ kind: 'receipt', renderedAt: expect.any(Date) as Date }),
      ])
    })

    it('payments-work sends a pending refund with Online platby off', async () => {
      const { paymentId, transId } = await started()
      comgateFake.pay(transId)
      await app.get(PaymentConfirmer, { strict: false }).sync(JIH, paymentId, 'reconcile')
      const { amountMinor } = await paymentOf(paymentId)
      const asked = await request(server())
        .post(url(`/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`))
        .set(getAuthHeader('test-reception-refund'))
        .send({ clientRequestId: randomUUID(), amountMinor, target: 'original_method', reason: 'customer_request' })
        .expect(201)
      const [{ id: refundId }] = asked.body as [{ id: string }]
      await setCentreModules(app, db, JIH, ONLY_PASSES)

      freezeDate(at(MINUTE).toISOString())
      await app.get(PaymentsWorkTask, { strict: false }).run(at(MINUTE))

      expect(await onJih((tx) => tx.refund.findUniqueOrThrow({ where: { id: refundId } }))).toMatchObject({
        status: 'accepted',
        sendAttempts: 1,
      })
      expect(comgateFake.payments.get(transId)?.refunds.map((refund) => refund.amount)).toEqual([amountMinor])
    })

    it('the Comgate push settles a booking with Online platby and Rezervace off', async () => {
      const { orderId, paymentId, transId } = await started()
      await setCentreModules(app, db, JIH, ONLY_PASSES)

      const res = await push(transId)

      expect(res.status).toBe(200)
      expect((await paymentOf(paymentId)).status).toBe('paid')
      expect(await bookingStatus(orderId)).toBe('confirmed_paid')
    })

    it('the Comgate push settles a pass, and delivers it, with Online platby and Permanentky off', async () => {
      const product = await f.mix8({ name: 'Mix 8 po vypnutí' })
      const start = await request(server())
        .post(url(`/${ME_PATH}/${MY_PRODUCT_ORDERS_PATH}`))
        .set(getAuthHeader('test-customer'))
        .send({ clientRequestId: randomUUID(), productId: product.id, channel: 'all', acceptTermsVersion: null })
        .expect(201)
      const { paymentId } = start.body as { paymentId: string }
      const { providerTransactionId } = await paymentOf(paymentId)
      await setCentreModules(app, db, JIH, ONLY_RESERVATIONS)

      const res = await push(providerTransactionId ?? '')

      expect(res.status).toBe(200)
      expect((await paymentOf(paymentId)).status).toBe('paid')
      expect(await onJih((tx) => tx.pass.count({ where: { productId: product.id } }))).toBe(1)
    })
  })

  describe('CreditExpiryTask', () => {
    const TODAY: LocalDate = '2027-06-15'
    const NOW = jihAt(TODAY, '12:00')
    const day = (offset: number): LocalDate => addDays(TODAY, offset)
    const TRUSTED = PEOPLE_IDS.jihTrusted
    let context: INestApplicationContext
    let db: ExtendedPrismaClient

    beforeAll(async () => {
      ;({ context, db } = await createTestTaskContext(CreditCronModule))
      await seedCentres(db)
      await seedDefaultBookingRules(db)
      await seedIdentities(db)
      await seedCatalogue(db)
    })

    afterAll(async () => {
      await context.close()
    })

    it('lapses a warned balance and warns of the next with Kredit off', async () => {
      const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
      await onJih(async (tx) => {
        await tx.centreSettings.update({ where: { centreId: JIH }, data: { creditExpiryMonths: RULE_MONTHS } })
        await plantCredit(tx, JANA, 50_000, anchorFor(day(-1)))
        await plantCredit(tx, TRUSTED, 20_000, anchorFor(day(30)))
      })
      await plantWarning(db, JIH, JANA, day(-1), { status: 'sent', sentAt: jihAt(day(-31), '09:00') })
      await setFlags(db, JIH, ONLY_PASSES)

      await context.get(CreditExpiryTask).run(NOW)

      const credit = context.get(CreditService)
      expect(await onJih((tx) => credit.balance(tx, JANA))).toBe(0)
      expect(await onJih((tx) => credit.balance(tx, TRUSTED))).toBe(20_000)
      const rows = await onJih((tx) => tx.notificationOutbox.findMany({ where: { centreId: JIH, status: 'pending' } }))
      expect(rows.map(({ dedupeKey }) => dedupeKey)).toEqual([warningKey(TRUSTED, day(30))])
    })
  })

  describe('Retention, erasure and the data copy', () => {
    const NOW = '2026-11-10T09:00:00.000Z'
    const now = new Date(NOW)
    const AT = new Date('2026-05-04T09:00:00.000Z')
    /** Everything the copy holds of a module that goes off, the old rows of each. */
    const SECTIONS = [
      'bookings',
      'orders',
      'attendance',
      'payments',
      'refunds',
      'credit',
      'passes',
      'memberships',
      'vouchers',
    ]
    let app: INestApplication
    let db: ExtendedPrismaClient

    const api = () => request(app.getHttpServer())
    const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
    const copy = async () => {
      const res = await api()
        .post(centreUrl('jih', `/${ME_TAG}/${ME_DATA_EXPORT_PATH}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      const file = JSON.parse(res.text) as Record<string, unknown[]>
      return { text: res.text, sections: Object.fromEntries(SECTIONS.map((name) => [name, file[name]])) }
    }

    beforeAll(async () => {
      ;({ app, db } = await createCardTestApp())
      freezeDate(NOW)
      const reception = await jihStaffId(db, 'test-reception')
      await onJih(async (tx) => {
        const { bookingId, orderId } = await cardBooking(tx, {
          profileId: JANA,
          startsAt: new Date('2026-05-02T16:00:00.000Z'),
          status: 'completed',
        })
        const self = await tx.person.findFirstOrThrow({ where: { customerProfileId: JANA, relation: 'self' } })
        await tx.attendance.create({
          data: {
            centreId: JIH,
            bookingId,
            personId: self.id,
            staffId: reception,
            method: 'desk_manual',
            checkedInAt: AT,
            day: new Date('2026-05-02T00:00:00.000Z'),
          },
        })
        await moneyRows(tx, {
          profileId: JANA,
          orderId,
          bookingId,
          staffId: reception,
          updatedBy: 'seed',
          note: 'Starý',
        })
        const duplicateId = await deskProfile(tx, { firstName: 'Jana', lastName: 'Dvojník', phoneE164: null })
        await tx.customerProfile.update({ where: { id: duplicateId }, data: { mergedIntoId: JANA, mergedAt: AT } })
        await productRows(tx, {
          profileId: JANA,
          duplicateId,
          orderId,
          staffId: reception,
          attemptIpHash: 'a'.repeat(64),
        })
      })
    })

    afterEach(async () => {
      await setCentreModules(app, db, JIH, ALL_ON)
    })

    afterAll(async () => {
      jest.useRealTimers()
      await app.close()
    })

    it.each([
      ['Rezervace', ONLY_PASSES],
      ['Permanentky', ONLY_RESERVATIONS],
    ])('customer-anonymise anonymises a due profile with %s off', async (_name, flags) => {
      const profileId = await onJih((tx) =>
        deskProfile(tx, { firstName: 'Karel', lastName: 'Starý', phoneE164: null, createdAt: monthsBefore(now, 60) }),
      )
      await setCentreModules(app, db, JIH, flags)

      await app.get(ClsService).run(() => anonymiseTaskOf(app).run(now))

      const { anonymisedAt } = await onJih((tx) =>
        tx.customerProfile.findUniqueOrThrow({ where: { id: profileId }, select: { anonymisedAt: true } }),
      )
      expect(anonymisedAt).toEqual(now)
    })

    it('the data copy holds what it held all on, with Rezervace, Kredit and Poukazy off', async () => {
      const allOn = await copy()
      for (const section of ['bookings', 'attendance', 'credit', 'vouchers'])
        expect(allOn.sections[section]?.length).toBeGreaterThan(0)

      await setCentreModules(app, db, JIH, ONLY_PASSES)

      expect((await copy()).sections).toEqual(allOn.sections)
    })

    it('the data copy holds what it held all on, with Permanentky off, and no entry code', async () => {
      const allOn = await copy()
      for (const section of ['passes', 'memberships']) expect(allOn.sections[section]?.length).toBeGreaterThan(0)

      await setCentreModules(app, db, JIH, ONLY_RESERVATIONS)

      const off = await copy()
      expect(off.sections).toEqual(allOn.sections)
      expect(off.text).not.toContain('entryToken')
    })

    it('erasure blockers answer as with all on, at the desk and for the customer', async () => {
      const blocked = await onJih(async (tx) => {
        const profileId = await deskProfile(tx, { firstName: 'Karel', lastName: 'Dlužník', phoneE164: null })
        await cardBooking(tx, { profileId, startsAt: plusHours(now, 48), status: 'confirmed_unpaid' })
        await plantCredit(tx, profileId, 15_000, AT)
        return profileId
      })
      const previews = async () => ({
        desk: await api()
          .get(centreUrl('jih', `/${CUSTOMERS_TAG}/${ERASURE_PREVIEW_PATH.replace(':customerId', blocked)}`))
          .set(getAuthHeader('test-centre-admin')),
        own: await api()
          .get(centreUrl('jih', `/${ME_TAG}/${ME_ERASURE_PREVIEW_PATH}`))
          .set(getAuthHeader('test-customer')),
      })
      const answersOf = ({ desk, own }: Awaited<ReturnType<typeof previews>>) => ({
        desk: { status: desk.status, body: desk.body as unknown },
        own: { status: own.status, body: own.body as unknown },
      })

      const allOn = answersOf(await previews())
      expect(allOn.desk).toEqual({
        status: 200,
        body: expect.objectContaining({ creditMinor: 15_000, blockers: ['upcoming_booking', 'credit'] }) as unknown,
      })
      expect(allOn.own.status).toBe(200)

      await setCentreModules(app, db, JIH, ONLY_PASSES)
      expect(answersOf(await previews())).toEqual(allOn)
    })
  })
})
