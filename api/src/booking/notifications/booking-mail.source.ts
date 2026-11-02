import {
  BookingEventKind,
  BookingOrigin,
  Language,
  NotificationKind,
  OutboxStatus,
  Prisma,
  RefundStatus,
  RefundTarget,
  Tender,
} from '../../../generated/prisma'
import { localPartsOf, todayIn, toLocalDate } from '../../catalogue/availability/local-time'
import { mailDay, mailMoney, mailPhone } from '../../notifications/mail/mail-format'
import {
  MailCentre,
  MailContent,
  MailDeferred,
  NotificationSource,
  OutboxRowView,
  TenantTx,
} from '../../notifications/notification-source.port'
import { TOTAL_LINE_KINDS } from '../../sales/orders/orders.service'
import { ENDED_STATUSES, INACTIVE_STATUSES } from '../bookings/booking-status'
import { bookingsIcs, ICS_SEQUENCE_SELECT, icsSequenceOf } from '../me/ics'
import { BOOKING_MAIL_COPY } from './booking-mail.copy'
import { mailSpan, mailStart } from './booking-mail-format'
import { isCurrent, isLive, isStillTrue, occupies, startsThen, watchMailDueAt } from './booking-mail-rules'

const ICS_TYPE = 'text/calendar; charset=utf-8'

const COURT_SELECT = {
  id: true,
  orderId: true,
  status: true,
  startsAt: true,
  endsAt: true,
  qrToken: true,
  activityId: true,
  resourceId: true,
  bookerProfileId: true,
  activity: { select: { name: true } },
  resource: { select: { name: true } },
  ...ICS_SEQUENCE_SELECT,
} satisfies Prisma.BookingSelect

type Court = Prisma.BookingGetPayload<{ select: typeof COURT_SELECT }>

/** An order's courts in display order, as every order answer lists them. */
const BY_COURT = [{ resource: { sortOrder: 'asc' as const } }, { resourceId: 'asc' as const }]

/** A row's payload field, or null when it is not what the writer writes: such a row is `stale`, never a guess. */
const textOf = (payload: unknown, field: string): string | null => {
  const value = (payload as Readonly<Record<string, unknown>> | null)?.[field]
  return typeof value === 'string' ? value : null
}

const numberOf = (payload: unknown, field: string): number | null => {
  const value = (payload as Readonly<Record<string, unknown>> | null)?.[field]
  return typeof value === 'number' ? value : null
}

const instantOf = (payload: unknown, field: string): Date | null => {
  const text = textOf(payload, field)
  if (text === null) return null
  const instant = new Date(text)
  return Number.isNaN(instant.getTime()) ? null : instant
}

const courtTitle = (court: Court, resourceName = court.resource.name): string =>
  `${court.activity.name} · ${resourceName}`

/** The subject's value: one court names its activity, several name only the time (design §2.7, frame G-N4). */
const whatOf = (courts: readonly Court[], { timezone }: MailCentre, language: Language): string => {
  const [first] = courts
  if (!first) return ''
  const earliest = courts.reduce(
    (soonest, court) => (court.startsAt < soonest ? court.startsAt : soonest),
    first.startsAt,
  )
  const when = mailStart(earliest, timezone, language)
  return courts.length === 1 ? `${first.activity.name}, ${when}` : when
}

/** What became of the booking's uses, as the row was written (passes design §5): nothing with no pass. */
const passUsesBlocks = (payload: unknown, copy: (typeof BOOKING_MAIL_COPY)[Language]) => {
  const returned = numberOf(payload, 'passUsesReturned')
  const kept = numberOf(payload, 'passUsesKept')
  return [
    ...(returned === null ? [] : [{ kind: 'text' as const, text: copy.passUses.returned(returned) }]),
    ...(kept === null ? [] : [{ kind: 'text' as const, text: copy.passUses.kept(kept) }]),
  ]
}

const courtBlocks = (courts: readonly Court[], { timezone }: MailCentre, language: Language) =>
  courts.map((court) => ({
    kind: 'court' as const,
    label: null,
    title: courtTitle(court),
    when: mailSpan(court, timezone, language),
    past: false,
  }))

/** One QR per court; with several, the caption says whose it is (frame G-N4). */
const codesOf = (courts: readonly Court[], language: Language) => {
  const copy = BOOKING_MAIL_COPY[language]
  return courts.map((court) => {
    const suffix = courts.length > 1 ? ` · ${court.resource.name}` : ''
    return { caption: `${copy.code}${suffix}`, alt: `${copy.codeAlt}${suffix}`, token: court.qrToken }
  })
}

/** `/bookings/<id>` for one court, `/bookings` for several (design §2.5). Ids and dates only. */
const myBookingsAction = (courts: readonly Court[], { origin }: MailCentre, language: Language) => {
  const [first] = courts
  const path = courts.length === 1 && first ? `/bookings/${first.id}` : '/bookings'
  return { label: BOOKING_MAIL_COPY[language].myBookings, href: `${origin}${path}` }
}

const pickerHref = ({ origin }: MailCentre, activityId: string, date: string): string =>
  `${origin}/book/${activityId}?date=${date}`

/** The `.ics` of the courts: `booking.ics` or `order.ics`, the same `UID` as `GET /me/.../calendar.ics` (design §2.2). */
const icsOf = (courts: readonly Court[], centre: MailCentre, now: Date) => ({
  filename: courts.length === 1 ? 'booking.ics' : 'order.ics',
  contentType: ICS_TYPE,
  content: bookingsIcs(
    {
      centreSlug: centre.slug,
      addressLines: centre.contact.addressLines,
      events: courts.map((court) => ({
        id: court.id,
        activityName: court.activity.name,
        resourceName: court.resource.name,
        startsAt: court.startsAt,
        endsAt: court.endsAt,
        sequence: icsSequenceOf(court),
      })),
    },
    now,
  ),
})

/**
 * Design §2.2, §2.3, §2.7: the seven booking kinds' content and truth, read under the tenant transaction on every
 * attempt. Everything comes from the row's ids and the booking as it is now; another centre's id is unreadable under
 * RLS, so that row is `stale`. Injects nothing (ADR draft C), so the worker's own root module provides it.
 */
export class BookingMailSource implements NotificationSource {
  readonly kinds = [
    NotificationKind.booking_confirmed,
    NotificationKind.booking_reminder,
    NotificationKind.booking_cancelled,
    NotificationKind.booking_moved,
    NotificationKind.booking_expired,
    NotificationKind.resource_closure,
    NotificationKind.watch_slot_free,
  ]

  load(tx: TenantTx, row: OutboxRowView, centre: MailCentre, now: Date): Promise<MailContent | MailDeferred | null> {
    switch (row.kind) {
      case NotificationKind.booking_confirmed:
        return this.confirmed(tx, row, centre, now)
      case NotificationKind.booking_reminder:
        return this.reminder(tx, row, centre, now)
      case NotificationKind.booking_cancelled:
        return this.cancelled(tx, row, centre, now)
      case NotificationKind.booking_moved:
        return this.moved(tx, row, centre, now)
      case NotificationKind.booking_expired:
        return this.expired(tx, row, centre, now)
      case NotificationKind.resource_closure:
        return this.closure(tx, row, centre, now)
      case NotificationKind.watch_slot_free:
        return this.watch(tx, row, centre, now)
      default:
        return Promise.resolve(null)
    }
  }

  private orderCourts(tx: TenantTx, orderId: string): Promise<Court[]> {
    return tx.booking.findMany({
      where: { orderId, deletedAt: null },
      select: COURT_SELECT,
      orderBy: BY_COURT,
    })
  }

  private court(tx: TenantTx, id: string): Promise<Court | null> {
    return tx.booking.findFirst({ where: { id, deletedAt: null }, select: COURT_SELECT })
  }

  private async confirmed(
    tx: TenantTx,
    { payload, language }: OutboxRowView,
    centre: MailCentre,
    now: Date,
  ): Promise<MailContent | null> {
    const orderId = textOf(payload, 'orderId')
    if (orderId === null) return null
    const bookings = await this.orderCourts(tx, orderId)
    if (!isStillTrue('booking_confirmed', { bookings }, now)) return null
    const courts = bookings.filter((booking) => isCurrent(booking, now))
    const copy = BOOKING_MAIL_COPY[language]
    const price = await this.priceLine(tx, orderId, bookings, centre, language)
    return {
      subject: copy.confirmed.subject(whatOf(courts, centre, language)),
      heading: copy.confirmed.heading,
      blocks: [
        { kind: 'text', text: copy.greeting },
        ...courtBlocks(courts, centre, language),
        ...(price === null ? [] : [{ kind: 'text' as const, text: price }]),
      ],
      codes: codesOf(courts, language),
      action: myBookingsAction(courts, centre, language),
      attachments: [icsOf(courts, centre, now)],
      documents: [],
      caption: null,
    }
  }

  /** Design §2.7: none once a court is no longer live, since the order's total would be wrong; nothing to pay, no line. */
  private async priceLine(
    tx: TenantTx,
    orderId: string,
    bookings: readonly Court[],
    { currency }: MailCentre,
    language: Language,
  ): Promise<string | null> {
    if (!bookings.every(isLive)) return null
    const copy = BOOKING_MAIL_COPY[language].confirmed
    if (bookings.every(({ status }) => status === 'confirmed_paid')) return copy.paid
    const { _sum } = await tx.orderLine.aggregate({
      where: {
        orderId,
        kind: { in: [...TOTAL_LINE_KINDS] },
        booking: { deletedAt: null, status: { notIn: [...ENDED_STATUSES] } },
      },
      _sum: { amountMinor: true },
    })
    const total = _sum.amountMinor ?? 0
    return total > 0 ? copy.price(mailMoney(total, currency, language)) : null
  }

  private async reminder(
    tx: TenantTx,
    { payload, language, recipientProfileId }: OutboxRowView,
    centre: MailCentre,
    now: Date,
  ): Promise<MailContent | null> {
    const orderId = textOf(payload, 'orderId')
    const startsAt = instantOf(payload, 'startsAt')
    if (orderId === null || startsAt === null) return null
    // A row queued before an opt-out, or brought back by a restore, is no longer wanted.
    const wanted = await tx.customerProfile.count({ where: { id: recipientProfileId, reminderEmails: true } })
    if (wanted === 0) return null
    const bookings = await this.orderCourts(tx, orderId)
    if (!isStillTrue('booking_reminder', { bookings, startsAt }, now)) return null
    const courts = bookings.filter((booking) => startsThen(booking, startsAt))
    const copy = BOOKING_MAIL_COPY[language]
    return {
      subject: copy.reminder.subject(whatOf(courts, centre, language)),
      heading: copy.reminder.heading,
      blocks: [{ kind: 'text', text: copy.greeting }, ...courtBlocks(courts, centre, language)],
      codes: codesOf(courts, language),
      action: myBookingsAction(courts, centre, language),
      attachments: [],
      documents: [],
      caption: copy.reminder.caption,
    }
  }

  private async cancelled(
    tx: TenantTx,
    { payload, language }: OutboxRowView,
    centre: MailCentre,
    now: Date,
  ): Promise<MailContent | null> {
    const bookingId = textOf(payload, 'bookingId')
    const court = bookingId === null ? null : await this.court(tx, bookingId)
    if (court === null || !isStillTrue('booking_cancelled', court, now)) return null
    const copy = BOOKING_MAIL_COPY[language]
    const fee = numberOf(payload, 'feeMinor') ?? 0
    const refunds = await this.refundLines(tx, court.id, centre, language)
    return {
      subject: copy.cancelled.subject(whatOf([court], centre, language)),
      heading: copy.cancelled.heading,
      blocks: [
        { kind: 'text', text: copy.greeting },
        ...courtBlocks([court], centre, language),
        ...(fee > 0
          ? [{ kind: 'text' as const, text: copy.cancelled.fee(mailMoney(fee, centre.currency, language)) }]
          : []),
        ...passUsesBlocks(payload, copy),
        ...refunds.map((text) => ({ kind: 'text' as const, text })),
      ],
      codes: [],
      action: {
        label: copy.cancelled.bookAgain,
        href: pickerHref(centre, court.activityId, localPartsOf(court.startsAt, centre.timezone).date),
      },
      attachments: [],
      documents: [],
      caption: null,
    }
  }

  /** Payments design §7.6: what goes back and where, by target. The refund's own mail says when it has gone. */
  private async refundLines(
    tx: TenantTx,
    bookingId: string,
    { currency, name }: MailCentre,
    language: Language,
  ): Promise<string[]> {
    const refunds = await tx.refund.groupBy({
      by: ['target', 'tender'],
      where: { bookingId, status: { not: RefundStatus.failed } },
      _sum: { amountMinor: true },
      orderBy: [{ target: 'asc' }, { tender: 'asc' }],
    })
    const copy = BOOKING_MAIL_COPY[language].cancelled
    const toOriginal = new Map<boolean, number>()
    const lines: string[] = []
    for (const { target, tender, _sum } of refunds) {
      const amount = _sum.amountMinor ?? 0
      if (amount <= 0) continue
      if (target === RefundTarget.credit) lines.push(copy.refundToCredit(mailMoney(amount, currency, language), name))
      else toOriginal.set(tender === Tender.voucher, (toOriginal.get(tender === Tender.voucher) ?? 0) + amount)
    }
    const original = toOriginal.get(false)
    const voucher = toOriginal.get(true)
    return [
      ...lines,
      ...(original === undefined ? [] : [copy.refundToOriginal(mailMoney(original, currency, language))]),
      ...(voucher === undefined ? [] : [copy.refundToVoucher(mailMoney(voucher, currency, language))]),
    ]
  }

  private async moved(
    tx: TenantTx,
    { payload, language }: OutboxRowView,
    centre: MailCentre,
    now: Date,
  ): Promise<MailContent | null> {
    const bookingId = textOf(payload, 'bookingId')
    const revision = numberOf(payload, 'revision')
    const court = bookingId === null ? null : await this.court(tx, bookingId)
    if (court === null || revision === null) return null
    const event = await tx.bookingEvent.findFirst({
      where: { bookingId: court.id, kind: BookingEventKind.moved },
      select: { details: true },
      orderBy: { id: 'desc' },
    })
    const latestRevision = numberOf(event?.details, 'revision')
    if (!isStillTrue('booking_moved', { ...court, revision, latestRevision }, now)) return null
    const fromResourceId = textOf(event?.details, 'fromResourceId')
    const fromStartsAt = instantOf(event?.details, 'fromStartsAt')
    const fromEndsAt = instantOf(event?.details, 'fromEndsAt')
    if (fromResourceId === null || fromStartsAt === null || fromEndsAt === null) return null
    const { name: fromResourceName } = await tx.resource.findUniqueOrThrow({
      where: { id: fromResourceId },
      select: { name: true },
    })
    const copy = BOOKING_MAIL_COPY[language]
    const toTotal = numberOf(event?.details, 'toTotalMinor')
    const priceChanged = toTotal !== null && toTotal !== numberOf(event?.details, 'fromTotalMinor')
    return {
      subject: copy.moved.subject(whatOf([court], centre, language)),
      heading: copy.moved.heading,
      blocks: [
        { kind: 'text', text: copy.greeting },
        {
          kind: 'court',
          label: copy.moved.now,
          title: courtTitle(court),
          when: mailSpan(court, centre.timezone, language),
          past: false,
        },
        {
          kind: 'court',
          label: copy.moved.was,
          title: courtTitle(court, fromResourceName),
          when: mailSpan({ startsAt: fromStartsAt, endsAt: fromEndsAt }, centre.timezone, language),
          past: true,
        },
        ...(priceChanged
          ? [{ kind: 'text' as const, text: copy.moved.newPrice(mailMoney(toTotal, centre.currency, language)) }]
          : []),
        ...passUsesBlocks(payload, copy),
      ],
      codes: [{ caption: copy.moved.codeStays, alt: copy.codeAlt, token: court.qrToken }],
      action: myBookingsAction([court], centre, language),
      attachments: [icsOf([court], centre, now)],
      documents: [],
      caption: null,
    }
  }

  private async expired(
    tx: TenantTx,
    { payload, language }: OutboxRowView,
    centre: MailCentre,
    now: Date,
  ): Promise<MailContent | null> {
    const orderId = textOf(payload, 'orderId')
    if (orderId === null) return null
    const courts = await this.orderCourts(tx, orderId)
    const [first] = courts
    if (!first) return null
    const rebooked = await this.bookerRebooked(tx, courts, now)
    if (!isStillTrue('booking_expired', { bookings: courts, rebooked }, now)) return null
    const copy = BOOKING_MAIL_COPY[language]
    return {
      subject: copy.expired.subject(whatOf(courts, centre, language)),
      heading: copy.expired.heading,
      blocks: [
        { kind: 'text', text: copy.greeting },
        ...courtBlocks(courts, centre, language),
        { kind: 'text', text: copy.expired.body },
      ],
      codes: [],
      action: {
        label: copy.book,
        href: pickerHref(centre, first.activityId, localPartsOf(first.startsAt, centre.timezone).date),
      },
      attachments: [],
      documents: [],
      caption: null,
    }
  }

  /** The booker holds or has a live booking over one of the expired windows on its resource. */
  private async bookerRebooked(tx: TenantTx, courts: readonly Court[], now: Date): Promise<boolean> {
    const others = await tx.booking.findMany({
      where: {
        deletedAt: null,
        status: { notIn: [...ENDED_STATUSES] },
        OR: courts.map(({ bookerProfileId, resourceId, startsAt, endsAt }) => ({
          bookerProfileId,
          resourceId,
          startsAt: { lt: endsAt },
          endsAt: { gt: startsAt },
        })),
      },
      select: { status: true, holdExpiresAt: true, origin: true },
    })
    return others.some((other) => occupies(other, now))
  }

  private async closure(
    tx: TenantTx,
    { payload, language }: OutboxRowView,
    centre: MailCentre,
    now: Date,
  ): Promise<MailContent | null> {
    const closureId = textOf(payload, 'closureId')
    const bookingId = textOf(payload, 'bookingId')
    if (closureId === null || bookingId === null) return null
    const court = await this.court(tx, bookingId)
    if (court === null) return null
    const closure = await tx.resourceClosure.findFirst({
      where: { id: closureId },
      select: { resourceId: true, startsAt: true, endsAt: true },
    })
    if (!isStillTrue('resource_closure', { closure, booking: court }, now)) return null
    const copy = BOOKING_MAIL_COPY[language]
    const { phone, email } = centre.contact
    const reception = [phone === null ? null : mailPhone(phone), email].filter((part) => part !== null).join(', ')
    return {
      subject: copy.closure.subject(whatOf([court], centre, language)),
      heading: copy.closure.heading,
      blocks: [
        { kind: 'text', text: copy.greeting },
        ...courtBlocks([court], centre, language),
        { kind: 'text', text: copy.closure.body },
        ...(reception.length > 0 ? [{ kind: 'text' as const, text: copy.closure.reception(reception) }] : []),
      ],
      codes: [],
      action: null,
      attachments: [],
      documents: [],
      caption: null,
    }
  }

  private async watch(
    tx: TenantTx,
    row: OutboxRowView,
    centre: MailCentre,
    now: Date,
  ): Promise<MailContent | MailDeferred | null> {
    const { language, payload } = row
    const watchId = textOf(payload, 'watchId')
    if (watchId === null) return null
    const watch = await tx.bookingWatch.findFirst({
      where: { id: watchId },
      select: {
        activityId: true,
        date: true,
        part: true,
        activity: { select: { name: true } },
        profile: { select: { blockedAt: true } },
      },
    })
    if (watch === null) return null
    const freed = await this.freedWindows(tx, payload)
    if (freed === null) return null
    const windows = await Promise.all(
      freed.map(async (window) => ({ endsAt: window.endsAt, taken: await this.isTaken(tx, window, now) })),
    )
    const date = toLocalDate(watch.date)
    const facts = {
      watch: { date, today: todayIn(centre.timezone, now), blockedOnline: watch.profile.blockedAt !== null },
      windows,
    }
    if (!isStillTrue('watch_slot_free', facts, now)) return null
    const lastSent = await tx.notificationOutbox.findFirst({
      where: {
        kind: NotificationKind.watch_slot_free,
        status: OutboxStatus.sent,
        dedupeKey: { startsWith: `${NotificationKind.watch_slot_free}:${watchId}:` },
      },
      select: { sentAt: true },
      orderBy: { sentAt: 'desc' },
    })
    const deferUntil = watchMailDueAt(lastSent?.sentAt ?? null, now)
    if (deferUntil !== null) return { deferUntil }
    const copy = BOOKING_MAIL_COPY[language]
    const day = `${watch.activity.name}, ${mailDay(date, language)}`
    return {
      subject: copy.watch.subject(day),
      heading: copy.watch.heading,
      blocks: [
        { kind: 'text', text: copy.greeting },
        { kind: 'text', text: `${day}${copy.watch.part[watch.part]}.` },
        { kind: 'text', text: copy.watch.body },
      ],
      codes: [],
      action: { label: copy.book, href: pickerHref(centre, watch.activityId, date) },
      attachments: [],
      documents: [],
      caption: null,
    }
  }

  /** The times the row says were freed (design §7.3): an order's expired courts, or the window in the payload. */
  private async freedWindows(
    tx: TenantTx,
    payload: unknown,
  ): Promise<readonly { resourceId: string; startsAt: Date; endsAt: Date }[] | null> {
    const orderId = textOf(payload, 'orderId')
    if (orderId !== null) {
      const courts = await this.orderCourts(tx, orderId)
      return courts.filter(({ status }) => status === 'expired')
    }
    const resourceId = textOf(payload, 'resourceId')
    const startsAt = instantOf(payload, 'startsAt')
    const endsAt = instantOf(payload, 'endsAt')
    return resourceId === null || startsAt === null || endsAt === null ? null : [{ resourceId, startsAt, endsAt }]
  }

  /** Another active booking on the window's resource: the same predicate as `booking_no_overlap`, minus stale holds. */
  private async isTaken(
    tx: TenantTx,
    { resourceId, startsAt, endsAt }: { resourceId: string; startsAt: Date; endsAt: Date },
    now: Date,
  ): Promise<boolean> {
    const others = await tx.booking.findMany({
      where: {
        resourceId,
        deletedAt: null,
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
        status: { notIn: [...INACTIVE_STATUSES] },
        origin: { not: BookingOrigin.imported_history },
      },
      select: { status: true, holdExpiresAt: true, origin: true },
    })
    return others.some((other) => occupies(other, now))
  }
}
