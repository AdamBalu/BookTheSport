import { INestApplicationContext, Type } from '@nestjs/common'
import { randomUUID } from 'node:crypto'

import { NotificationKind, Prisma } from '../../generated/prisma'
import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { NotificationsCronModule } from '../../src/notifications/cron/notifications-cron.module'
import { NotificationsSendTask } from '../../src/notifications/cron/notifications-send.task'
import { MAIL_SENDER } from '../../src/notifications/mail/mail-sender.port'
import { MailContent, NOTIFICATION_SOURCES, NotificationSource } from '../../src/notifications/notification-source.port'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { inCentre } from './centre.utils'
import { FakeMailSender } from './fake-mail-sender'

export const STUB_SUBJECT = 'Stub subject of the e-mail'

export const STUB_CONTENT: MailContent = {
  subject: STUB_SUBJECT,
  heading: 'Stub heading',
  blocks: [{ kind: 'text', text: 'Stub text' }],
  action: null,
  codes: [],
  attachments: [],
  documents: [],
  caption: null,
}

/** The worker's one source in these specs: answers the kinds given, and `load` is what the test makes it. */
const stubSource = (kinds: readonly NotificationKind[]) => {
  const load = jest.fn<ReturnType<NotificationSource['load']>, Parameters<NotificationSource['load']>>()
  const source: NotificationSource = { kinds, load }
  return { source, load }
}

export interface WorkerHarness {
  context: INestApplicationContext
  db: ExtendedPrismaClient
  task: NotificationsSendTask
  sender: FakeMailSender
  load: ReturnType<typeof stubSource>['load']
}

/** The worker on its own root module on a fresh database, with the fake sender and the stub source (design §7.2). */
export async function workerHarness(
  rootModule: Type = NotificationsCronModule,
  kinds: readonly NotificationKind[] = ['booking_confirmed'],
): Promise<WorkerHarness> {
  const sender = new FakeMailSender()
  const { source, load } = stubSource(kinds)
  const { context, db } = await createTestTaskContext(rootModule, undefined, [
    { provide: MAIL_SENDER, useValue: sender },
    { provide: NOTIFICATION_SOURCES, useValue: [source] },
  ])
  await seedCentres(db)
  await seedIdentities(db)
  return { context, db, task: context.get(NotificationsSendTask), sender, load }
}

export interface QueuedRow {
  recipientProfileId: string
  kind?: NotificationKind
  sendAfter: Date
  createdAt?: Date
  attempts?: number
  status?: Prisma.NotificationOutboxCreateManyInput['status']
  claimedAt?: Date
}

/** Writes outbox rows as the owner; returns their ids, in the order given. */
export async function queueRows<const T extends readonly QueuedRow[]>(
  db: ExtendedPrismaClient,
  centreId: string,
  rows: T,
): Promise<{ [K in keyof T]: string }> {
  const data = rows.map(({ kind = 'booking_confirmed', ...row }) => {
    const id = randomUUID()
    return { ...row, id, centreId, kind, language: 'cs' as const, dedupeKey: `${kind}:${id}`, payload: {} }
  })
  await inCentre(db, centreId, (tx) => tx.notificationOutbox.createMany({ data }))
  return data.map(({ id }) => id) as { [K in keyof T]: string }
}

/** The state of a row as the worker leaves it. */
export const rowState = (db: ExtendedPrismaClient, centreId: string, id: string) =>
  inCentre(db, centreId, (tx) =>
    tx.notificationOutbox.findUniqueOrThrow({
      where: { id },
      select: { status: true, attempts: true, sendAfter: true, sentAt: true, outcome: true, claimedAt: true },
    }),
  )

/** Empties the outbox between tests; the owner filters the centre explicitly (PGlite's owner bypasses RLS). */
export const clearOutbox = (db: ExtendedPrismaClient, centreId: string) =>
  inCentre(db, centreId, (tx) => tx.notificationOutbox.deleteMany({ where: { centreId } }))
