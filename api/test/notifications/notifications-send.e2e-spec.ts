import { INestApplicationContext } from '@nestjs/common'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { seedSite, SITE_DOCUMENT_IDS } from '../../prisma/seed/site.seed'
import { CustomLogger, LogRecord } from '../../src/logging/logger.service'
import { NotificationsSendTask } from '../../src/notifications/cron/notifications-send.task'
import { claimBatch } from '../../src/notifications/outbox-claims'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { asApp, inCentre, TEST_BASE_DOMAIN } from '../utils/centre.utils'
import { FakeMailSender, smtpFailure } from '../utils/fake-mail-sender'
import {
  clearOutbox,
  QueuedRow,
  queueRows,
  rowState,
  STUB_CONTENT,
  STUB_SUBJECT,
  WorkerHarness,
  workerHarness,
} from '../utils/notifications.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const JIH_PROFILE = PEOPLE_IDS.jihCustomer
const SEVER_PROFILE = PEOPLE_IDS.severCustomer
const CUSTOMER_EMAIL = 'test-customer@example.com'
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const NOW = new Date('2026-11-10T09:00:00.000Z')
const ago = (ms: number) => new Date(NOW.getTime() - ms)
const later = (ms: number) => new Date(NOW.getTime() + ms)

/** A due row of jih's customer, written a minute ago. */
const due = (fields: Partial<QueuedRow> = {}): QueuedRow => ({
  recipientProfileId: JIH_PROFILE,
  createdAt: ago(MINUTE),
  sendAfter: ago(MINUTE),
  ...fields,
})
const severDue = (fields: Partial<QueuedRow> = {}) => due({ recipientProfileId: SEVER_PROFILE, ...fields })

/**
 * The worker (design §5) on its own root module with a stub source and the fake sender: the claim, the lease, every
 * failure class, the send-time reads, the round-robin, and the log lines. The real kinds and copy are `booking-mail.e2e-spec.ts`.
 */
describe('NotificationsSendTask', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let task: NotificationsSendTask
  let sender: FakeMailSender
  let load: WorkerHarness['load']

  const jihState = (id: string) => rowState(db, JIH, id)
  const setProfile = (
    id: string,
    data: { emailNormalized?: string | null; mergedIntoId?: string | null; mergedAt?: Date | null },
  ) => inCentre(db, JIH, (tx) => tx.customerProfile.update({ where: { id }, data }))
  const setCentreStatus = (id: string, status: 'active' | 'suspended') =>
    db.centre.update({ where: { id }, data: { status, suspendedAt: status === 'suspended' ? NOW : null } })
  const centreOf = (message: { from: { name: string } }) => message.from.name
  /** Every structured line the worker logged, at any level. */
  const spyLogs = () => {
    const logger = context.get(CustomLogger)
    const spies = [jest.spyOn(logger, 'log'), jest.spyOn(logger, 'warn'), jest.spyOn(logger, 'error')]
    return () => spies.flatMap((spy) => spy.mock.calls.map(([record]) => record as LogRecord))
  }

  beforeAll(async () => {
    ;({ context, db, task, sender, load } = await workerHarness())
  })

  beforeEach(() => {
    load.mockReset()
    load.mockResolvedValue(STUB_CONTENT)
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    sender.reset()
    await clearOutbox(db, JIH)
    await clearOutbox(db, SEVER)
  })

  afterAll(async () => {
    await context.close()
  })

  describe('one run (§5.1)', () => {
    it('sends a due row and records it', async () => {
      const [id] = await queueRows(db, JIH, [due()])

      await task.run(NOW)

      expect(await jihState(id)).toEqual({
        status: 'sent',
        attempts: 1,
        sendAfter: ago(MINUTE),
        sentAt: NOW,
        outcome: null,
        claimedAt: NOW,
      })
      expect(sender.sent).toEqual([
        {
          from: { name: 'Sportcentrum Jih', address: 'no-reply@bookthesport.test' },
          replyTo: null,
          to: CUSTOMER_EMAIL,
          subject: STUB_SUBJECT,
          messageId: `<${id}@bookthesport.test>`,
          headers: { 'Auto-Submitted': 'auto-generated' },
          html: expect.stringContaining('Stub heading') as string,
          text: expect.stringMatching(/^Stub heading\n\nStub text\n\nSportcentrum Jih/) as string,
          inlineImages: [],
          attachments: [],
        },
      ])
    })

    it('hands the source the row and the centre, with the origin from config', async () => {
      const [id] = await queueRows(db, JIH, [due()])

      await task.run(NOW)

      const [call] = load.mock.calls
      expect(call?.[1]).toEqual({
        id,
        kind: 'booking_confirmed',
        language: 'cs',
        recipientProfileId: JIH_PROFILE,
        payload: {},
        dedupeKey: `booking_confirmed:${id}`,
        createdAt: ago(MINUTE),
        attempts: 1,
      })
      expect(call?.[2]).toMatchObject({
        id: JIH,
        slug: 'jih',
        name: 'Sportcentrum Jih',
        timezone: 'Europe/Prague',
        currency: 'CZK',
        origin: `http://jih.${TEST_BASE_DOMAIN}`,
      })
      expect(call?.[3]).toEqual(NOW)
    })

    it('reads the logo, the contact and the address of the centre site, and takes the Reply-To from it', async () => {
      await seedSite(db)
      await queueRows(db, JIH, [due()])

      await task.run(NOW)

      expect(load.mock.calls[0]?.[2]).toMatchObject({
        logoUrl: `http://jih.${TEST_BASE_DOMAIN}/api/files/${SITE_DOCUMENT_IDS.jihLogo}`,
        contact: {
          phone: '+420500100200',
          email: 'recepce@sportcentrum-jih.cz',
          addressLines: ['Jižní 1234/5', '639 00 Brno'],
        },
      })
      expect(sender.sent[0]?.replyTo).toBe('recepce@sportcentrum-jih.cz')
      await inCentre(db, JIH, (tx) => tx.centreSite.update({ where: { centreId: JIH }, data: { contactEmail: null } }))
    })

    it('claims the oldest first and leaves rows not due, soft-deleted, or already settled alone', async () => {
      const [third, first, second, notDue, deleted, sent] = await queueRows(db, JIH, [
        due({ sendAfter: ago(MINUTE) }),
        due({ sendAfter: ago(3 * MINUTE) }),
        due({ sendAfter: ago(2 * MINUTE) }),
        due({ sendAfter: later(1) }),
        due(),
        due(),
      ])
      await inCentre(db, JIH, async (tx) => {
        await tx.notificationOutbox.update({ where: { id: deleted }, data: { deletedAt: ago(MINUTE) } })
        await tx.notificationOutbox.update({ where: { id: sent }, data: { status: 'sent', sentAt: ago(MINUTE) } })
      })

      await task.run(NOW)

      expect(sender.sent.map(({ messageId }) => messageId)).toEqual(
        [first, second, third].map((id) => `<${id}@bookthesport.test>`),
      )
      expect(await jihState(notDue)).toMatchObject({ status: 'pending', attempts: 0 })
      expect(await jihState(deleted)).toMatchObject({ status: 'pending', attempts: 0 })
      expect(await jihState(sent)).toMatchObject({ status: 'sent', attempts: 0 })
    })

    it('sends nothing twice: a second run finds no due row', async () => {
      await queueRows(db, JIH, [due()])
      await task.run(NOW)
      await task.run(later(MINUTE))
      expect(sender.attempts).toHaveLength(1)
    })

    it('takes turns: one batch per centre until none has work, so a busy centre starves nobody', async () => {
      await queueRows(
        db,
        JIH,
        Array.from({ length: 100 }, () => due()),
      )
      await queueRows(
        db,
        SEVER,
        Array.from({ length: 30 }, () => severDue()),
      )

      await task.run(NOW)

      const senders = sender.sent.map(centreOf)
      const blocks = (name: string, count: number) => Array.from({ length: count }, () => name)
      const [jih, sever] = ['Sportcentrum Jih', 'Sportcentrum Sever']
      expect(senders).toEqual([
        // A batch that was full gets another turn; sever's second batch of 10 ends its turns.
        ...blocks(jih, 20),
        ...blocks(sever, 20),
        ...blocks(jih, 20),
        ...blocks(sever, 10),
        ...blocks(jih, 60),
      ])
    })

    it('stops taking turns when the run has used its 50 seconds', async () => {
      await queueRows(
        db,
        JIH,
        Array.from({ length: 25 }, () => due()),
      )
      const realNow = Date.now.bind(Date)
      let elapsed = 0
      jest.spyOn(Date, 'now').mockImplementation(() => realNow() + elapsed)
      load.mockImplementation(() => {
        elapsed = 50_000
        return Promise.resolve(STUB_CONTENT)
      })

      await task.run(NOW)

      expect(sender.sent).toHaveLength(20)
    })

    it('a centre that throws does not stop the others, and the run throws at the end', async () => {
      const [jihRow] = await queueRows(db, JIH, [due()])
      const [severRow] = await queueRows(db, SEVER, [severDue()])
      const tenantDb = context.get(TenantDb)
      const run = tenantDb.run.bind(tenantDb)
      jest
        .spyOn(tenantDb, 'run')
        .mockImplementation(((centreId: string, fn: never) =>
          centreId === JIH ? Promise.reject(new TypeError('boom')) : run(centreId, fn)) as typeof tenantDb.run)
      const logs = spyLogs()

      await expect(task.run(NOW)).rejects.toThrow('Notifications failed in 1 centre(s).')

      expect(await jihState(jihRow)).toMatchObject({ status: 'pending', attempts: 0 })
      expect(await rowState(db, SEVER, severRow)).toMatchObject({ status: 'sent' })
      expect(logs()).toContainEqual({
        message: 'Notifications of a centre could not be processed',
        code: 'NOTIFICATIONS_CENTRE_FAILED',
        centreId: JIH,
        reason: 'TypeError',
      })
    })
  })

  describe('failure classes (§5.2)', () => {
    it('rejected: failed at once, no retry', async () => {
      const [id] = await queueRows(db, JIH, [due()])
      sender.failNext(smtpFailure({ code: 'EENVELOPE', responseCode: 550 }))

      await task.run(NOW)

      expect(await jihState(id)).toMatchObject({ status: 'failed', outcome: 'rejected', attempts: 1, sentAt: null })
      await task.run(later(6 * HOUR))
      expect(sender.attempts).toHaveLength(1)
    })

    it('temporary: backs off 5 min, 15 min, 1 h, 4 h, then the fifth failure is final', async () => {
      const [id] = await queueRows(db, JIH, [due()])
      let at = NOW
      for (const { attempts, delay } of [
        { attempts: 1, delay: 5 * MINUTE },
        { attempts: 2, delay: 15 * MINUTE },
        { attempts: 3, delay: HOUR },
        { attempts: 4, delay: 4 * HOUR },
      ]) {
        sender.failNext(smtpFailure({ responseCode: 451 }))
        await task.run(at)
        const sendAfter = new Date(at.getTime() + delay)
        expect(await jihState(id)).toEqual({
          status: 'pending',
          attempts,
          sendAfter,
          sentAt: null,
          outcome: null,
          claimedAt: null,
        })
        // Not due a millisecond before its time.
        await task.run(new Date(sendAfter.getTime() - 1))
        expect(sender.attempts).toHaveLength(attempts)
        at = sendAfter
      }
      sender.failNext(smtpFailure({ responseCode: 451 }))

      await task.run(at)

      expect(await jihState(id)).toMatchObject({ status: 'failed', outcome: 'retries_exhausted', attempts: 5 })
      expect(sender.attempts).toHaveLength(5)
    })

    it('temporary, then accepted: the same Message-ID on every attempt', async () => {
      const [id] = await queueRows(db, JIH, [due()])
      sender.failNext(smtpFailure({ responseCode: 421 }))

      await task.run(NOW)
      await task.run(later(5 * MINUTE))

      expect(sender.attempts.map(({ messageId }) => messageId)).toEqual(
        Array.from({ length: 2 }, () => `<${id}@bookthesport.test>`),
      )
      expect(await jihState(id)).toMatchObject({ status: 'sent', attempts: 2 })
    })

    it('unavailable: stops the whole run, burns no attempts, releases the rest of the batch, and exits non-zero', async () => {
      const [sent, failing, untried] = await queueRows(db, JIH, [
        due({ sendAfter: ago(3 * MINUTE) }),
        due({ sendAfter: ago(2 * MINUTE), attempts: 2 }),
        due({ sendAfter: ago(MINUTE) }),
      ])
      const [otherCentre] = await queueRows(db, SEVER, [severDue()])
      load.mockImplementationOnce(() => Promise.resolve(STUB_CONTENT))
      load.mockImplementationOnce(() => {
        sender.failNext(smtpFailure({ code: 'ECONNECTION' }))
        return Promise.resolve(STUB_CONTENT)
      })

      await expect(task.run(NOW)).rejects.toThrow('The mail server is unavailable.')

      expect(sender.attempts).toHaveLength(2)
      expect(await jihState(sent)).toMatchObject({ status: 'sent', attempts: 1 })
      expect(await jihState(failing)).toEqual({
        status: 'pending',
        attempts: 2,
        sendAfter: later(MINUTE),
        sentAt: null,
        outcome: null,
        claimedAt: null,
      })
      expect(await jihState(untried)).toEqual({
        status: 'pending',
        attempts: 0,
        sendAfter: later(MINUTE),
        sentAt: null,
        outcome: null,
        claimedAt: null,
      })
      expect(await rowState(db, SEVER, otherCentre)).toMatchObject({ status: 'pending', attempts: 0 })
    })

    it('a refused login is unavailable too: nobody is told their address is bad', async () => {
      const [id] = await queueRows(db, JIH, [due()])
      sender.failNext(smtpFailure({ code: 'EAUTH', responseCode: 535 }))

      await expect(task.run(NOW)).rejects.toThrow('The mail server is unavailable.')

      expect(await jihState(id)).toMatchObject({ status: 'pending', attempts: 0, outcome: null })
    })

    it('no source for the kind: failed and logged, never retried', async () => {
      const [id] = await queueRows(db, JIH, [due({ kind: 'payment_receipt' })])
      const logs = spyLogs()

      await task.run(NOW)

      expect(await jihState(id)).toMatchObject({ status: 'failed', outcome: 'no_source', attempts: 1 })
      expect(sender.attempts).toEqual([])
      expect(logs()).toContainEqual({
        message: 'A notification could not be sent',
        code: 'NOTIFICATION_FAILED',
        centreId: JIH,
        outboxId: id,
        kind: 'payment_receipt',
        outcome: 'no_source',
        responseCode: null,
      })
    })

    it('a source that throws on one row: that row retries, the later rows and the next centre still go', async () => {
      const [broken, fine] = await queueRows(db, JIH, [
        due({ sendAfter: ago(2 * MINUTE) }),
        due({ sendAfter: ago(MINUTE) }),
      ])
      const [otherCentre] = await queueRows(db, SEVER, [severDue()])
      load.mockImplementation((_tx, row) =>
        row.id === broken ? Promise.reject(new RangeError(CUSTOMER_EMAIL)) : Promise.resolve(STUB_CONTENT),
      )
      const logs = spyLogs()

      await task.run(NOW)

      expect(await jihState(broken)).toEqual({
        status: 'pending',
        attempts: 1,
        sendAfter: later(5 * MINUTE),
        sentAt: null,
        outcome: null,
        claimedAt: null,
      })
      expect(await jihState(fine)).toMatchObject({ status: 'sent' })
      expect(await rowState(db, SEVER, otherCentre)).toMatchObject({ status: 'sent' })
      expect(logs()).toContainEqual(
        expect.objectContaining({ code: 'NOTIFICATION_FAILED', outboxId: broken, outcome: null, reason: 'RangeError' }),
      )
    })

    it('a source that keeps throwing runs out of attempts like any temporary failure', async () => {
      const [id] = await queueRows(db, JIH, [due({ attempts: 4 })])
      load.mockRejectedValue(new TypeError('bug'))

      await task.run(NOW)

      expect(await jihState(id)).toMatchObject({ status: 'failed', outcome: 'retries_exhausted', attempts: 5 })
    })

    it('a source answering null: skipped as stale, nothing sent', async () => {
      const [id] = await queueRows(db, JIH, [due()])
      load.mockResolvedValue(null)

      await task.run(NOW)

      expect(await jihState(id)).toMatchObject({ status: 'skipped', outcome: 'stale', sentAt: null })
      expect(sender.attempts).toEqual([])
    })
  })

  describe('the lease (§5.1)', () => {
    it('returns a row of a dead run after 15 minutes and sends it, the attempt stays counted', async () => {
      const [lapsed, live] = await queueRows(db, JIH, [
        due({ status: 'sending', claimedAt: new Date(ago(15 * MINUTE).getTime() - 1), attempts: 2 }),
        due({ status: 'sending', claimedAt: ago(15 * MINUTE), attempts: 1 }),
      ])

      await task.run(NOW)

      expect(await jihState(lapsed)).toMatchObject({ status: 'sent', attempts: 3 })
      expect(await jihState(live)).toMatchObject({ status: 'sending', attempts: 1 })
    })

    it('ends a lapsed row on its last attempt as failed, and logs it', async () => {
      const [id] = await queueRows(db, JIH, [due({ status: 'sending', claimedAt: ago(16 * MINUTE), attempts: 5 })])
      const logs = spyLogs()

      await task.run(NOW)

      expect(await jihState(id)).toMatchObject({ status: 'failed', outcome: 'retries_exhausted', attempts: 5 })
      expect(sender.attempts).toEqual([])
      expect(logs()).toContainEqual(
        expect.objectContaining({ code: 'NOTIFICATION_FAILED', outboxId: id, outcome: 'retries_exhausted' }),
      )
    })
  })

  describe('general checks at send time (§2.3, §2.4)', () => {
    it('skips a row over 48 h old, measured from createdAt, and sends one just under', async () => {
      const [old, young] = await queueRows(db, JIH, [
        due({ createdAt: ago(48 * HOUR + MINUTE), sendAfter: ago(MINUTE) }),
        due({ createdAt: ago(48 * HOUR - MINUTE), sendAfter: ago(MINUTE) }),
      ])

      await task.run(NOW)

      expect(await jihState(old)).toMatchObject({ status: 'skipped', outcome: 'too_late', attempts: 1 })
      expect(await jihState(young)).toMatchObject({ status: 'sent' })
      expect(sender.sent).toHaveLength(1)
      expect(load).toHaveBeenCalledTimes(1)
    })

    it('skips a recipient with no address, without logging a failure', async () => {
      const [id] = await queueRows(db, JIH, [due({ recipientProfileId: PEOPLE_IDS.walkIn })])
      const logs = spyLogs()

      await task.run(NOW)

      expect(await jihState(id)).toMatchObject({ status: 'skipped', outcome: 'no_address' })
      expect(sender.attempts).toEqual([])
      expect(logs().map(({ code }) => code)).toEqual(['NOTIFICATIONS_SENT'])
    })

    it('a source that defers: pending until its time, no attempt used, no failure logged, then sent', async () => {
      const [id] = await queueRows(db, JIH, [due()])
      load.mockResolvedValueOnce({ deferUntil: later(MINUTE) })
      const logs = spyLogs()

      await task.run(NOW)

      expect(await jihState(id)).toEqual({
        status: 'pending',
        attempts: 0,
        sendAfter: later(MINUTE),
        sentAt: null,
        outcome: null,
        claimedAt: null,
      })
      expect(sender.attempts).toEqual([])
      expect(logs()).toEqual([
        expect.objectContaining({ code: 'NOTIFICATIONS_SENT', deferred: 1, retried: 0, failed: 0 }),
      ])

      await task.run(later(MINUTE - 1))
      expect(sender.attempts).toEqual([])
      await task.run(later(MINUTE))
      expect(await jihState(id)).toMatchObject({ status: 'sent', attempts: 1 })
    })

    it('goes to the address on the profile at send time (Review Focus 1)', async () => {
      await queueRows(db, JIH, [due({ recipientProfileId: PEOPLE_IDS.claimFixture })])
      const original = 'test-claimer@example.com'
      await setProfile(PEOPLE_IDS.claimFixture, { emailNormalized: 'corrected@example.com' })

      await task.run(NOW)

      expect(sender.sent.map(({ to }) => to)).toEqual(['corrected@example.com'])
      await setProfile(PEOPLE_IDS.claimFixture, { emailNormalized: original })
    })

    it('goes nowhere when the e-mail was removed after the row was written (Review Focus 1)', async () => {
      const [id] = await queueRows(db, JIH, [due({ recipientProfileId: PEOPLE_IDS.claimFixture })])
      await setProfile(PEOPLE_IDS.claimFixture, { emailNormalized: null })

      await task.run(NOW)

      expect(await jihState(id)).toMatchObject({ status: 'skipped', outcome: 'no_address' })
      await setProfile(PEOPLE_IDS.claimFixture, { emailNormalized: 'test-claimer@example.com' })
    })

    it('follows a merged recipient once, to the survivor', async () => {
      await queueRows(db, JIH, [due({ recipientProfileId: PEOPLE_IDS.walkIn })])
      await setProfile(PEOPLE_IDS.walkIn, { mergedIntoId: JIH_PROFILE, mergedAt: ago(MINUTE) })

      await task.run(NOW)

      expect(sender.sent.map(({ to }) => to)).toEqual([CUSTOMER_EMAIL])
      await setProfile(PEOPLE_IDS.walkIn, { mergedIntoId: null, mergedAt: null })
    })
  })

  describe('a suspended centre (ADR-0033)', () => {
    afterEach(async () => {
      await setCentreStatus(SEVER, 'active')
    })

    it('stays untouched, then a young row is sent and an old one is too late after reactivation', async () => {
      const [young, old] = await queueRows(db, SEVER, [
        severDue({ createdAt: ago(HOUR) }),
        severDue({ createdAt: ago(47 * HOUR) }),
      ])
      await setCentreStatus(SEVER, 'suspended')

      await task.run(NOW)

      expect(await rowState(db, SEVER, young)).toMatchObject({ status: 'pending', attempts: 0, claimedAt: null })
      expect(await rowState(db, SEVER, old)).toMatchObject({ status: 'pending', attempts: 0, claimedAt: null })
      expect(sender.attempts).toEqual([])

      await setCentreStatus(SEVER, 'active')
      await task.run(later(2 * HOUR))

      expect(await rowState(db, SEVER, young)).toMatchObject({ status: 'sent' })
      expect(await rowState(db, SEVER, old)).toMatchObject({ status: 'skipped', outcome: 'too_late' })
    })
  })

  describe('a trial centre (trial design §6 S4)', () => {
    // Its own trial centre: a standard centre never becomes one (centre_kind_guard).
    let trialId: string
    let trialProfile: string

    beforeAll(async () => {
      ;({ id: trialId } = await db.centre.create({
        data: {
          slug: 'trial-notify',
          name: 'Zkušební centrum',
          currency: 'CZK',
          defaultLanguage: 'cs',
          kind: 'trial',
          trialExpiresAt: later(14 * 24 * HOUR),
        },
        select: { id: true },
      }))
      ;({ id: trialProfile } = await inCentre(db, trialId, (tx) =>
        tx.customerProfile.create({ data: { centreId: trialId, language: 'cs' }, select: { id: true } }),
      ))
    })

    afterEach(async () => {
      await clearOutbox(db, trialId)
    })

    // Gone again, so the other tests count the centres they always did.
    afterAll(async () => {
      await inCentre(db, trialId, (tx) => tx.customerProfile.delete({ where: { id: trialProfile } }))
      await db.centre.delete({ where: { id: trialId } })
    })

    it('ends every due row skipped as suppressed and sends nothing, while the other centres still send', async () => {
      const trialDue = (fields: Partial<QueuedRow> = {}) => due({ recipientProfileId: trialProfile, ...fields })
      const [first, second] = await queueRows(db, trialId, [trialDue(), trialDue({ sendAfter: ago(2 * MINUTE) })])
      const [jihRow] = await queueRows(db, JIH, [due()])
      const logs = spyLogs()

      await task.run(NOW)

      for (const id of [first, second]) {
        expect(await rowState(db, trialId, id)).toEqual({
          status: 'skipped',
          attempts: 1,
          sendAfter: expect.any(Date) as Date,
          sentAt: null,
          outcome: 'suppressed',
          claimedAt: NOW,
        })
      }
      expect(load).toHaveBeenCalledTimes(1)
      expect(sender.attempts.map(({ to }) => to)).toEqual([CUSTOMER_EMAIL])
      expect(sender.sent.map(centreOf)).toEqual(['Sportcentrum Jih'])
      expect(await jihState(jihRow)).toMatchObject({ status: 'sent' })
      expect(logs()).toEqual([expect.objectContaining({ code: 'NOTIFICATIONS_SENT', sent: 1, skipped: 2 })])
    })
  })

  describe('tenancy (§6, §11.1)', () => {
    it("A's context cannot claim B's rows: RLS is the filter", async () => {
      const [jihRow] = await queueRows(db, JIH, [due()])
      const [severRow] = await queueRows(db, SEVER, [severDue()])

      const claimed = await asApp(db, JIH, (tx) => claimBatch(tx, NOW, 20))

      expect(claimed.map(({ id }) => id)).toEqual([jihRow])
      expect(await rowState(db, SEVER, severRow)).toMatchObject({ status: 'pending', attempts: 0 })
    })

    it('claims nothing with no centre set', async () => {
      await queueRows(db, JIH, [due()])
      expect(await asApp(db, null, (tx) => claimBatch(tx, NOW, 20))).toEqual([])
    })
  })

  describe('logs (§6, NFR-11)', () => {
    it('hold ids and codes only, never the address, the subject or the mail server message', async () => {
      const quoting = `550 5.1.1 <${CUSTOMER_EMAIL}>: Recipient address rejected`
      const [rejected, retried, sent] = await queueRows(db, JIH, [
        due({ sendAfter: ago(3 * MINUTE) }),
        due({ sendAfter: ago(2 * MINUTE) }),
        due({ sendAfter: ago(MINUTE) }),
      ])
      sender.failNext(
        smtpFailure({ responseCode: 550, message: quoting }),
        smtpFailure({ responseCode: 451, message: `451 greylisted ${CUSTOMER_EMAIL}` }),
      )
      const logs = spyLogs()

      await task.run(NOW)

      expect(await jihState(sent)).toMatchObject({ status: 'sent' })
      const failure = { message: 'A notification could not be sent', code: 'NOTIFICATION_FAILED', centreId: JIH }
      expect(logs()).toEqual([
        {
          message: 'Notifications processed',
          code: 'NOTIFICATIONS_SENT',
          centres: 5,
          sent: 1,
          skipped: 0,
          retried: 1,
          deferred: 0,
          failed: 1,
        },
        { ...failure, outboxId: rejected, kind: 'booking_confirmed', outcome: 'rejected', responseCode: 550 },
        { ...failure, outboxId: retried, kind: 'booking_confirmed', outcome: null, responseCode: 451 },
      ])
      const logged = JSON.stringify(logs())
      expect(logged).not.toContain('example.com')
      expect(logged).not.toContain(STUB_SUBJECT)
      expect(logged).not.toContain('Recipient address rejected')
    })
  })
})
