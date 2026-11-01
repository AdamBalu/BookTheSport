import { INestApplicationContext } from '@nestjs/common'
import { randomUUID } from 'node:crypto'

import { Language, OutboxStatus } from '../../generated/prisma'
import { seedDefaultBookingRules } from '../../prisma/seed/booking.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { addDays, LocalDate } from '../../src/catalogue/availability/local-time'
import { NotificationsCronModule } from '../../src/notifications/cron/notifications-cron.module'
import { NotificationsSendTask } from '../../src/notifications/cron/notifications-send.task'
import { MAIL_SENDER, MailMessage } from '../../src/notifications/mail/mail-sender.port'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { jihAt } from '../utils/booking.utils'
import { inCentre, TEST_BASE_DOMAIN } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { FakeMailSender } from '../utils/fake-mail-sender'
import { anchorFor, clearCredit, plantCredit, RULE_MONTHS } from './credit-fixtures'

const JIH = CENTRE_IDS.jih
const JANA = PEOPLE_IDS.jihCustomer
const DUPLICATE = PEOPLE_IDS.walkIn
const TODAY: LocalDate = '2027-06-15'
const NOW = jihAt(TODAY, '12:00')
const LAST_DAY = addDays(TODAY, 30)
/** Currency formatting holds its figure together with no-break spaces. */
const plain = (text: string) => text.replace(/\u00a0/g, ' ')

/** CRD-5, frame G-KC9, through the real worker, source and renderer. "Both sentences are exactly what the system does." */
describe('Credit expiry warning e-mail', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  const sender = new FakeMailSender()

  const queue = (language: Language, payload: object = { expiresOn: LAST_DAY, balanceMinor: 124_000 }) =>
    inCentre(db, JIH, async (tx) => {
      const { id } = await tx.notificationOutbox.create({
        data: {
          centreId: JIH,
          recipientProfileId: JANA,
          kind: 'credit_expiry_warning',
          language,
          dedupeKey: `credit_expiry_warning:${randomUUID()}`,
          payload,
          sendAfter: NOW,
          createdAt: NOW,
        },
        select: { id: true },
      })
      return id
    })
  const stateOf = (id: string) =>
    inCentre(db, JIH, (tx) =>
      tx.notificationOutbox.findUniqueOrThrow({ where: { id }, select: { status: true, outcome: true } }),
    )
  const send = async (): Promise<void> => {
    sender.reset()
    await context.get(NotificationsSendTask).run(NOW)
  }
  const sentOf = async (id: string): Promise<MailMessage> => {
    await send()
    expect(await stateOf(id)).toEqual({ status: OutboxStatus.sent, outcome: null })
    const [message] = sender.sent
    if (!message) throw new Error('Nothing was sent.')
    return message
  }
  const expectStale = async (id: string) => {
    await send()
    expect(await stateOf(id)).toEqual({ status: OutboxStatus.skipped, outcome: 'stale' })
    expect(sender.attempts).toEqual([])
  }

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(NotificationsCronModule, undefined, [
      { provide: MAIL_SENDER, useValue: sender },
    ]))
    await seedCentres(db)
    await seedDefaultBookingRules(db)
    await seedIdentities(db)
  })

  beforeEach(async () => {
    freezeDate(NOW.toISOString())
    await inCentre(db, JIH, async (tx) => {
      await tx.centreSettings.update({ where: { centreId: JIH }, data: { creditExpiryMonths: RULE_MONTHS } })
      await plantCredit(tx, JANA, 124_000, anchorFor(LAST_DAY))
    })
  })

  afterEach(async () => {
    jest.useRealTimers()
    await inCentre(db, JIH, async (tx) => {
      await tx.notificationOutbox.deleteMany({ where: { centreId: JIH } })
      await clearCredit(tx, JIH)
      await tx.customerProfile.updateMany({ where: { id: DUPLICATE }, data: { mergedIntoId: null, mergedAt: null } })
    })
  })

  afterAll(async () => {
    await context.close()
  })

  it('states the day the money really lapses: a rule switched on late starts the 30 days, it names no day long past', async () => {
    await inCentre(db, JIH, async (tx) => {
      await clearCredit(tx, JIH)
      await plantCredit(tx, JANA, 124_000, new Date('2020-01-15T10:00:00.000Z'))
    })
    const message = await sentOf(await queue('cs', { expiresOn: '2021-01-15', balanceMinor: 124_000 }))

    // Thirty days from the send: what the job acts on.
    expect(message.subject).toContain('propadne 15. 7. 2027')
    expect(message.subject).not.toContain('2021')
  })

  it('cs: the frame, line by line, with no name in it', async () => {
    const message = await sentOf(await queue('cs'))

    const centre = await inCentre(db, JIH, (tx) =>
      tx.centre.findUniqueOrThrow({ where: { id: JIH }, select: { name: true, slug: true } }),
    )
    expect(message.subject).toBe(`Kredit u ${centre.name} propadne 16. 7. 2027`)
    expect(plain(message.text)).toContain(
      [
        'Kredit brzy propadne',
        'Dobrý den,',
        `Kredit 1 240 Kč u ${centre.name} propadne 16. 7. 2027.`,
        'Propadnutí posune další návštěva nebo pohyb na kreditu.',
        `Otevřít kredit: http://${centre.slug}.${TEST_BASE_DOMAIN}/credit`,
      ].join('\n\n'),
    )
    expect(message.text).not.toContain('Nováková')
    expect(message.html).not.toContain('Nováková')
  })

  it('en: the same layout', async () => {
    const message = await sentOf(await queue('en'))

    const { name } = await inCentre(db, JIH, (tx) =>
      tx.centre.findUniqueOrThrow({ where: { id: JIH }, select: { name: true } }),
    )
    expect(message.subject).toBe(`Your credit at ${name} lapses on 16 Jul 2027`)
    expect(plain(message.text)).toContain(
      [
        'Your credit lapses soon',
        'Hello,',
        `Your credit of CZK 1,240 at ${name} lapses on 16 Jul 2027.`,
        'Your next visit or a movement on your credit moves this date.',
      ].join('\n\n'),
    )
  })

  it('states the balance now, not the one the row was written with', async () => {
    const id = await queue('cs', { expiresOn: LAST_DAY, balanceMinor: 1 })

    const message = await sentOf(id)

    expect(plain(message.text)).toContain('Kredit 1 240 Kč')
  })

  it('ends stale when a movement moved the date', async () => {
    const id = await queue('cs')
    await inCentre(db, JIH, (tx) => plantCredit(tx, JANA, 100, jihAt(TODAY, '09:00')))

    await expectStale(id)
  })

  it('ends stale when the rule changed', async () => {
    const id = await queue('cs')
    await inCentre(db, JIH, (tx) =>
      tx.centreSettings.update({ where: { centreId: JIH }, data: { creditExpiryMonths: 24 } }),
    )

    await expectStale(id)
  })

  it('ends stale when the rule was switched off', async () => {
    const id = await queue('cs')
    await inCentre(db, JIH, (tx) =>
      tx.centreSettings.update({ where: { centreId: JIH }, data: { creditExpiryMonths: null } }),
    )

    await expectStale(id)
  })

  it('ends stale when nothing is left to lapse', async () => {
    const id = await queue('cs')
    await inCentre(db, JIH, (tx) => plantCredit(tx, JANA, -124_000, anchorFor(LAST_DAY)))

    await expectStale(id)
  })

  it('ends stale for a profile merged away', async () => {
    const id = await inCentre(db, JIH, async (tx) => {
      await tx.customerProfile.update({ where: { id: DUPLICATE }, data: { mergedIntoId: JANA, mergedAt: NOW } })
      const row = await tx.notificationOutbox.create({
        data: {
          centreId: JIH,
          recipientProfileId: DUPLICATE,
          kind: 'credit_expiry_warning',
          language: 'cs',
          dedupeKey: `credit_expiry_warning:${randomUUID()}`,
          payload: { expiresOn: LAST_DAY, balanceMinor: 124_000 },
          sendAfter: NOW,
          createdAt: NOW,
        },
        select: { id: true },
      })
      return row.id
    })

    await expectStale(id)
  })

  it('ends stale with a payload the writer never writes', async () => {
    await expectStale(await queue('cs', {}))
  })
})
