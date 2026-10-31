import { Language, NotificationKind, Prisma } from '../../generated/prisma'

/** What an outbox payload may hold (notifications design §2.1): ids, instants and minor amounts, never personal data. */
type OutboxPayload = Readonly<Record<string, string | number>>

export interface OutboxRowInput {
  centreId: string
  recipientProfileId: string
  /** The recipient profile's language: the e-mail is written in it. */
  language: Language
  kind: NotificationKind
  /** The ids that make the event unique for its kind, e.g. `[bookingId]` or `[watchId, bookingId, version]`. */
  dedupeIds: readonly string[]
  payload: OutboxPayload
  sendAfter: Date
}

/**
 * One `NotificationOutbox` row (NOT-1–3), written in its cause's transaction and sent by the notifications worker. The
 * dedupe key is `<kind>:<id>[:<id>…]` (e.g. `booking_confirmed:<bookingId>`, `watch_slot_free:<watchId>:<bookingId>:<version>`),
 * unique per centre, so a row is written once per event: write with `createMany({ skipDuplicates: true })`. Pure.
 */
export function outboxRow(input: OutboxRowInput): Prisma.NotificationOutboxCreateManyInput {
  return {
    centreId: input.centreId,
    recipientProfileId: input.recipientProfileId,
    kind: input.kind,
    language: input.language,
    dedupeKey: [input.kind, ...input.dedupeIds].join(':'),
    payload: { ...input.payload },
    sendAfter: input.sendAfter,
  }
}
