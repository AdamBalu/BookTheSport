import { INestApplication } from '@nestjs/common'
import { createHash, randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { HoldExpiryService } from '../../src/booking/bookings/hold-expiry.service'
import { BOOKING_PATH, BOOKINGS_PATH, WATCHES_PATH } from '../../src/booking/config'
import { fromLocalDate } from '../../src/catalogue/availability/local-time'
import { CUSTOMERS_TAG, ME_TAG, PROFILE_PATH } from '../../src/customer/config'
import { ANONYMISE_PATH } from '../../src/customer-data/config'
import {
  BLOCK_PATH,
  BOOKING_LIMIT_LIFT_PATH,
  CARD_PATH,
  CUSTOMER_PARAM,
  MERGE_PATH,
  PAY_LATER_PATH,
} from '../../src/customer-desk/config'
import { CENTRES_PATH, REACTIVATE_PATH, SUSPEND_PATH } from '../../src/platform/centres/config'
import { PLATFORM_TAG } from '../../src/platform/config'
import { RESTORES_PATH } from '../../src/platform/snapshots/config'
import { DataJobRunner } from '../../src/platform/snapshots/data-job.runner'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { customerUrl } from '../customer-desk/desk-fixtures'
import { accountIdOf, getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { jihAt, ownerBooking } from '../utils/booking.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'

const CENTRES = `/${PLATFORM_TAG}/${CENTRES_PATH}`
const RESTORES_URL = `/${PLATFORM_TAG}/${RESTORES_PATH}`
const CARD = centreUrl('jih', `/${CUSTOMERS_TAG}/${CARD_PATH.replace(`:${CUSTOMER_PARAM}`, PEOPLE_IDS.evaSvobodova)}`)
const BOOKINGS = centreUrl('jih', `/${BOOKINGS_PATH}`)
const ME_PROFILE = centreUrl('jih', `/${ME_TAG}/${PROFILE_PATH}`)
/** Any court: the staff block refuses a hold before it looks at the time. */
const HOLD = {
  activityId: CATALOGUE_IDS.activities.squash,
  resourceIds: [CATALOGUE_IDS.resources.squashKurt4],
  startsAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  minutes: 60,
}
const BOOKING_BLOCKED = 'BOOKING_BLOCKED'

/**
 * Who may get in is not data to rewind: the staff member let go and the tablet revoked since a snapshot stay so through its
 * restore, whoever asks for it and whatever the snapshot says. Staff invited since are gone, as the runbook says.
 */
describe('A restore and the access withdrawn since its snapshot', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const api = () => request(app.getHttpServer())
  const asPlatform = { Host: platformHost, ...platformAdminToken() }

  const exportJih = async (): Promise<string> => {
    const res = await api().post(`${CENTRES}/${JIH}/snapshots`).set(asPlatform)
    expect(res.status).toBe(202)
    await app.get(DataJobRunner, { strict: false }).idle()
    return res.body.id as string
  }
  const restoreJih = async (snapshotId: string): Promise<string> => {
    await api().post(`${CENTRES}/${JIH}/${SUSPEND_PATH}`).set(asPlatform).expect(200)
    const res = await api().post(RESTORES_URL).set(asPlatform).send({ snapshotId })
    expect(res.status).toBe(202)
    await app.get(DataJobRunner, { strict: false }).idle()
    const { status, failureCode } = (
      await api()
        .get(`${RESTORES_URL}/${String(res.body.id)}`)
        .set(asPlatform)
    ).body
    expect({ status, failureCode }).toEqual({ status: 'completed', failureCode: null })
    await api().post(`${CENTRES}/${JIH}/${REACTIVATE_PATH}`).set(asPlatform).expect(200)
    return res.body.id as string
  }
  const staffOf = async (username: 'test-reception' | 'test-reception-refund') => {
    const userAccountId = await accountIdOf(db, username)
    return inCentre(db, JIH, (tx) => tx.staffMember.findFirstOrThrow({ where: { centreId: JIH, userAccountId } }))
  }
  const carriedOf = async (restoreId: string): Promise<unknown> => {
    const entries = await inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.findMany({ where: { centreId: JIH, entityType: 'CentreRestore', entityId: restoreId } }),
    )
    return entries.map(({ newValues }) => newValues)
  }

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
  })

  it('a staff member deactivated since stays out', async () => {
    const reception = () => api().get(CARD).set(getAuthHeader('test-reception'))
    expect((await reception()).status).toBe(200)
    const snapshotId = await exportJih()
    const { id } = await staffOf('test-reception')
    const deactivatedAt = new Date()
    await inCentre(db, JIH, (tx) => tx.staffMember.update({ where: { id }, data: { deactivatedAt } }))
    expect((await reception()).status).toBe(404)

    const restoreId = await restoreJih(snapshotId)

    expect((await staffOf('test-reception')).deactivatedAt).toEqual(deactivatedAt)
    expect((await reception()).status).toBe(404)
    expect(await carriedOf(restoreId)).toEqual([{ carried: { staffAccessKept: [id] } }])
    await inCentre(db, JIH, (tx) => tx.staffMember.update({ where: { id }, data: { deactivatedAt: null } }))
  })

  it('a permission or a role taken away since stays away', async () => {
    const { id, canRefund } = await staffOf('test-reception-refund')
    expect(canRefund).toBe(true)
    const snapshotId = await exportJih()
    await inCentre(db, JIH, (tx) => tx.staffMember.update({ where: { id }, data: { canRefund: false } }))

    const restoreId = await restoreJih(snapshotId)

    expect((await staffOf('test-reception-refund')).canRefund).toBe(false)
    expect(await carriedOf(restoreId)).toEqual([{ carried: { staffAccessKept: [id] } }])
    await inCentre(db, JIH, (tx) => tx.staffMember.update({ where: { id }, data: { canRefund: true } }))
  })

  it('a staff member the snapshot does not hold is gone, as before', async () => {
    const snapshotId = await exportJih()
    const userAccountId = await accountIdOf(db, 'test-customer')
    await inCentre(db, JIH, (tx) =>
      tx.staffMember.create({ data: { centreId: JIH, userAccountId, role: 'reception' } }),
    )

    await restoreJih(snapshotId)

    const left = await inCentre(db, JIH, (tx) => tx.staffMember.count({ where: { centreId: JIH, userAccountId } }))
    expect(left).toBe(0)
  })

  it('a tablet revoked since stays revoked, and one paired since is gone', async () => {
    const { id: createdByStaffId } = await staffOf('test-reception')
    const pair = (centreId: string) =>
      inCentre(db, centreId, (tx) =>
        tx.checkInKiosk.create({
          data: { centreId, createdByStaffId, tokenHash: createHash('sha256').update(randomUUID()).digest('hex') },
        }),
      )
    const stolen = await pair(JIH)
    const snapshotId = await exportJih()
    const revokedAt = new Date()
    await inCentre(db, JIH, (tx) => tx.checkInKiosk.update({ where: { id: stolen.id }, data: { revokedAt } }))
    const later = await pair(JIH)

    const restoreId = await restoreJih(snapshotId)

    const kiosks = await inCentre(db, JIH, (tx) =>
      tx.checkInKiosk.findMany({ where: { id: { in: [stolen.id, later.id] } }, select: { id: true, revokedAt: true } }),
    )
    expect(kiosks).toEqual([{ id: stolen.id, revokedAt }])
    expect(await carriedOf(restoreId)).toEqual([{ carried: { kiosksRevoked: [stolen.id] } }])
  })

  describe('what the centre or the customer decided about a customer since', () => {
    const { jihCustomer: CUSTOMER, jihBlocked: BLOCKED } = PEOPLE_IDS
    const reception = () => getAuthHeader('test-reception')
    const admin = () => getAuthHeader('test-centre-admin')
    const block = (id: string, reason = 'Opakovaně nezaplacené rezervace.') =>
      api().put(customerUrl(BLOCK_PATH, id)).set(reception()).send({ reason }).expect(200)
    const unblock = (id: string) => api().delete(customerUrl(BLOCK_PATH, id)).set(reception()).expect(204)
    const holdAs = (username: 'test-customer' | 'test-customer-blocked') =>
      api().post(BOOKINGS).set(getAuthHeader(username)).send(HOLD)
    const reminders = (reminderEmails: boolean) =>
      api().patch(ME_PROFILE).set(getAuthHeader('test-customer')).send({ reminderEmails }).expect(200)
    const payLater = (trusted: boolean) =>
      api().put(customerUrl(PAY_LATER_PATH, CUSTOMER)).set(admin()).send({ trusted }).expect(200)
    const liftLimit = () => api().post(customerUrl(BOOKING_LIMIT_LIFT_PATH, CUSTOMER)).set(reception()).expect(200)
    const setLift = (bookingLimitLiftedAt: Date | null) =>
      inCentre(db, JIH, (tx) => tx.customerProfile.update({ where: { id: CUSTOMER }, data: { bookingLimitLiftedAt } }))
    const profile = (id: string) =>
      inCentre(db, JIH, (tx) =>
        tx.customerProfile.findUniqueOrThrow({
          where: { id },
          select: {
            blockedAt: true,
            blockReason: true,
            blockedByStaffId: true,
            reminderEmails: true,
            trustedPayLater: true,
            bookingLimitLiftedAt: true,
            anonymisedAt: true,
          },
        }),
      )
    const walkIn = (firstName: string) =>
      inCentre(db, JIH, (tx) => deskProfile(tx, { firstName, lastName: 'Obnovený', phoneE164: null }))

    afterEach(async () => {
      await unblock(CUSTOMER)
      await reminders(true)
      await payLater(false)
      await setLift(null)
    })

    it('a customer blocked since stays blocked, with the reason and its author, and can not book online', async () => {
      const snapshotId = await exportJih()
      await block(CUSTOMER)
      const blocked = await profile(CUSTOMER)
      expect(blocked.blockedAt).not.toBeNull()

      const restoreId = await restoreJih(snapshotId)

      expect(await profile(CUSTOMER)).toEqual(blocked)
      const held = await holdAs('test-customer')
      expect({ status: held.status, code: held.body.code }).toEqual({ status: 409, code: BOOKING_BLOCKED })
      expect(await carriedOf(restoreId)).toEqual([{ carried: { customersBlocked: [CUSTOMER] } }])
    })

    it('a customer unblocked since stays unblocked, and the block no longer stops a booking', async () => {
      await block(BLOCKED)
      expect((await holdAs('test-customer-blocked')).body.code).toBe(BOOKING_BLOCKED)
      const snapshotId = await exportJih()
      await unblock(BLOCKED)

      const restoreId = await restoreJih(snapshotId)

      expect(await profile(BLOCKED)).toMatchObject({ blockedAt: null, blockReason: null, blockedByStaffId: null })
      expect((await holdAs('test-customer-blocked')).body.code).not.toBe(BOOKING_BLOCKED)
      expect(await carriedOf(restoreId)).toEqual([{ carried: { customersUnblocked: [BLOCKED] } }])
    })

    it('reminders turned off since stay off', async () => {
      const snapshotId = await exportJih()
      await reminders(false)

      const restoreId = await restoreJih(snapshotId)

      expect((await profile(CUSTOMER)).reminderEmails).toBe(false)
      expect(await carriedOf(restoreId)).toEqual([{ carried: { remindersOff: [CUSTOMER] } }])
    })

    it('reminders turned on again since stay on', async () => {
      await reminders(false)
      const snapshotId = await exportJih()
      await reminders(true)

      const restoreId = await restoreJih(snapshotId)

      expect((await profile(CUSTOMER)).reminderEmails).toBe(true)
      expect(await carriedOf(restoreId)).toEqual([{ carried: { remindersOn: [CUSTOMER] } }])
    })

    it('trusted pay later withdrawn since stays withdrawn', async () => {
      await payLater(true)
      const snapshotId = await exportJih()
      await payLater(false)

      const restoreId = await restoreJih(snapshotId)

      expect((await profile(CUSTOMER)).trustedPayLater).toBe(false)
      expect(await carriedOf(restoreId)).toEqual([{ carried: { payLaterOff: [CUSTOMER] } }])
    })

    it('trusted pay later given since stays given', async () => {
      const snapshotId = await exportJih()
      await payLater(true)

      const restoreId = await restoreJih(snapshotId)

      expect((await profile(CUSTOMER)).trustedPayLater).toBe(true)
      expect(await carriedOf(restoreId)).toEqual([{ carried: { payLaterOn: [CUSTOMER] } }])
    })

    it('a booking limit lifted since stays lifted', async () => {
      const snapshotId = await exportJih()
      await liftLimit()
      const { bookingLimitLiftedAt } = await profile(CUSTOMER)
      expect(bookingLimitLiftedAt).toEqual(expect.any(Date))

      const restoreId = await restoreJih(snapshotId)

      expect((await profile(CUSTOMER)).bookingLimitLiftedAt).toEqual(bookingLimitLiftedAt)
      expect(await carriedOf(restoreId)).toEqual([{ carried: { bookingLimitLiftsKept: [CUSTOMER] } }])
    })

    it('a lift the customer no longer has does not come back', async () => {
      await setLift(new Date())
      const snapshotId = await exportJih()
      await setLift(null)

      const restoreId = await restoreJih(snapshotId)

      expect((await profile(CUSTOMER)).bookingLimitLiftedAt).toBeNull()
      expect(await carriedOf(restoreId)).toEqual([{ carried: { bookingLimitLiftsKept: [CUSTOMER] } }])
    })

    it('a watch removed since stays removed and sends nothing; one left alone still does', async () => {
      const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10)
      const watching = (customerProfileId: string) => ({
        centreId: JIH,
        customerProfileId,
        activityId: CATALOGUE_IDS.activities.squash,
        date: fromLocalDate(day),
        part: 'all_day' as const,
      })
      const [removed, kept] = await inCentre(db, JIH, (tx) =>
        Promise.all([
          tx.bookingWatch.create({ data: watching(CUSTOMER), select: { id: true } }),
          tx.bookingWatch.create({ data: watching(PEOPLE_IDS.jihTrusted), select: { id: true } }),
        ]),
      )
      const snapshotId = await exportJih()
      await api()
        .delete(centreUrl('jih', `/${BOOKING_PATH}/${WATCHES_PATH}/${removed.id}`))
        .set(getAuthHeader('test-customer'))
        .expect(204)

      const restoreId = await restoreJih(snapshotId)

      expect(await carriedOf(restoreId)).toEqual([{ carried: { watchesRemoved: [removed.id] } }])
      const told = await inCentre(db, JIH, async (tx) => {
        await ownerBooking(tx, {
          centreId: JIH,
          profileId: PEOPLE_IDS.jihLimited,
          activityId: CATALOGUE_IDS.activities.squash,
          resourceId: CATALOGUE_IDS.resources.squashKurt4,
          startsAt: jihAt(day, '18:00'),
          endsAt: jihAt(day, '19:00'),
          status: 'held',
          holdExpiresAt: new Date(Date.now() - 60_000),
        })
        const holds = app.get(HoldExpiryService, { strict: false })
        await holds.expireBatch(tx, { id: JIH, timezone: 'Europe/Prague' }, new Date(), 10)
        return tx.notificationOutbox.findMany({
          where: { kind: 'watch_slot_free', recipientProfileId: { in: [CUSTOMER, PEOPLE_IDS.jihTrusted] } },
          select: { recipientProfileId: true, payload: true },
        })
      })
      expect(told).toEqual([
        { recipientProfileId: PEOPLE_IDS.jihTrusted, payload: expect.objectContaining({ watchId: kept.id }) },
      ])
    })

    it('a watch added since goes with the snapshot', async () => {
      const snapshotId = await exportJih()
      const { id } = await inCentre(db, JIH, (tx) =>
        tx.bookingWatch.create({
          data: {
            centreId: JIH,
            customerProfileId: CUSTOMER,
            activityId: CATALOGUE_IDS.activities.squash,
            date: fromLocalDate(new Date(Date.now() + 6 * 86_400_000).toISOString().slice(0, 10)),
            part: 'all_day',
          },
          select: { id: true },
        }),
      )

      const restoreId = await restoreJih(snapshotId)

      expect(await inCentre(db, JIH, (tx) => tx.bookingWatch.count({ where: { id } }))).toBe(0)
      expect(await carriedOf(restoreId)).toEqual([])
    })

    it('a customer only the snapshot holds comes back as it says, blocked and with reminders off', async () => {
      const before = await exportJih()
      const id = await walkIn('Jenom')
      await block(id, 'Jen v zálohách.')
      await inCentre(db, JIH, (tx) => tx.customerProfile.update({ where: { id }, data: { reminderEmails: false } }))
      const held = await profile(id)
      const withThem = await exportJih()
      await restoreJih(before)
      expect(await inCentre(db, JIH, (tx) => tx.customerProfile.count({ where: { id } }))).toBe(0)

      await restoreJih(withThem)

      expect(await profile(id)).toEqual(held)
    })

    it('a customer erased since stays erased, whatever the snapshot said of their block', async () => {
      const id = await walkIn('Vymazaný')
      await block(id, 'Před výmazem.')
      const snapshotId = await exportJih()
      const erased = await api().post(customerUrl(ANONYMISE_PATH, id)).set(admin()).send({ acceptDebt: false })
      expect(erased.status).toBe(200)

      const restoreId = await restoreJih(snapshotId)

      expect(await profile(id)).toMatchObject({
        anonymisedAt: expect.any(Date),
        blockedAt: null,
        blockReason: null,
        blockedByStaffId: null,
        reminderEmails: false,
      })
      expect(await carriedOf(restoreId)).toEqual([])
    })

    it('a block by someone the snapshot does not hold stays and names them, and they stay out', async () => {
      const id = await walkIn('Blokovaný')
      const snapshotId = await exportJih()
      const userAccountId = await accountIdOf(db, 'test-customer-trusted')
      const author = await inCentre(db, JIH, (tx) =>
        tx.staffMember.create({ data: { centreId: JIH, userAccountId, role: 'reception', activatedAt: new Date() } }),
      )
      await inCentre(db, JIH, (tx) =>
        tx.customerProfile.update({
          where: { id },
          data: {
            blockedAt: new Date(),
            blockReason: 'Blokoval nový kolega.',
            blockedByStaffId: author.id,
            updatedBy: userAccountId,
          },
        }),
      )

      const restoreId = await restoreJih(snapshotId)

      expect(await profile(id)).toMatchObject({ blockReason: 'Blokoval nový kolega.', blockedByStaffId: author.id })
      const kept = await inCentre(db, JIH, (tx) => tx.staffMember.findUniqueOrThrow({ where: { id: author.id } }))
      expect(kept.deactivatedAt).toEqual(expect.any(Date))
      expect(await carriedOf(restoreId)).toEqual([
        { carried: { customersBlocked: [id], blockAuthorsKept: [author.id] } },
      ])
      await inCentre(db, JIH, async (tx) => {
        await tx.customerProfile.update({
          where: { id },
          data: { blockedAt: null, blockReason: null, blockedByStaffId: null },
        })
        await tx.staffMember.delete({ where: { id: author.id } })
      })
    })

    it('a block an import wrote goes with the import: nobody decided it', async () => {
      const id = await walkIn('Importovaný')
      const snapshotId = await exportJih()
      const { id: acting } = await staffOf('test-reception')
      await inCentre(db, JIH, (tx) =>
        tx.customerProfile.update({
          where: { id },
          data: { blockedAt: new Date(), blockReason: 'Import', blockedByStaffId: acting },
        }),
      )

      const restoreId = await restoreJih(snapshotId)

      expect((await profile(id)).blockedAt).toBeNull()
      expect(await carriedOf(restoreId)).toEqual([])
    })

    it('a duplicate blocked and merged since is still blocked when the merge goes', async () => {
      const survivor = await walkIn('Přeživší')
      const duplicate = await walkIn('Duplicitní')
      const snapshotId = await exportJih()
      await block(duplicate)
      const merged = await api().post(customerUrl(MERGE_PATH, survivor)).set(admin()).send({ duplicateId: duplicate })
      expect(merged.status).toBeLessThan(300)

      await restoreJih(snapshotId)

      const after = await inCentre(db, JIH, (tx) =>
        tx.customerProfile.findMany({
          where: { id: { in: [survivor, duplicate] } },
          select: { blockReason: true, mergedAt: true },
        }),
      )
      expect(after).toEqual([
        { blockReason: 'Opakovaně nezaplacené rezervace.', mergedAt: null },
        { blockReason: 'Opakovaně nezaplacené rezervace.', mergedAt: null },
      ])
    })
  })

  it('nothing withdrawn since: the centre log gains nothing', async () => {
    const snapshotId = await exportJih()
    expect(await carriedOf(await restoreJih(snapshotId))).toEqual([])
  })

  afterAll(async () => {
    await app.close()
  })
})
