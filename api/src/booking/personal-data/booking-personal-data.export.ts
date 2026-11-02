import { Prisma } from '../../../generated/prisma'
import { toLocalDate } from '../../catalogue/availability/local-time'
import { PersonalDataInput, TenantTx } from '../../customer-data/personal-data.port'

/**
 * The booking step's part of the customer's copy (customer-data-gdpr design §2.5, §7.1): bookings with their lines and
 * events, orders with their due parts, attendance, benefit cards, watches and e-mails. Staff identity never appears: no
 * staff id, no `updatedBy`, no kiosk, no event `details`, an event's actor only as its kind. A notification's payload and
 * a booking's QR token and pricing trace stay out too: they say nothing about the person a customer could read.
 *
 * `deletedAt: Prisma.skip` overrides the soft-delete extension's filter: a soft-deleted row is still this person's data
 * (design §5.3, the documented exception to ADR-0041).
 */
export async function exportBookingData(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, unknown[]>> {
  const profileIds = [...input.profileIds]
  const personIds = [...input.personIds]
  const orders = await tx.order.findMany({
    where: { customerProfileId: { in: profileIds } },
    select: {
      id: true,
      status: true,
      currency: true,
      createdAt: true,
      lines: {
        select: {
          bookingId: true,
          kind: true,
          label: true,
          revision: true,
          quantity: true,
          unitPriceMinor: true,
          amountMinor: true,
          vatRateBp: true,
          createdAt: true,
        },
        orderBy: { id: 'asc' },
      },
      dueParts: {
        select: { seq: true, purpose: true, amountMinor: true, dueAt: true, createdAt: true },
        orderBy: { seq: 'asc' },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const bookings = await tx.booking.findMany({
    // A person can also be a participant of a booking someone else made; the file then says nothing about that booker.
    where: {
      OR: [{ bookerProfileId: { in: profileIds } }, { participants: { some: { personId: { in: personIds } } } }],
    },
    select: {
      id: true,
      orderId: true,
      status: true,
      source: true,
      origin: true,
      startsAt: true,
      endsAt: true,
      payLater: true,
      createdAt: true,
      activity: { select: { name: true } },
      resource: { select: { name: true } },
      participants: { where: { personId: { in: personIds } }, select: { personId: true }, orderBy: { id: 'asc' } },
      events: {
        select: { kind: true, fromStatus: true, toStatus: true, actorKind: true, limitStrike: true, createdAt: true },
        orderBy: { id: 'asc' },
      },
    },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
  })
  const attendance = await tx.attendance.findMany({
    where: { personId: { in: personIds }, deletedAt: Prisma.skip },
    select: {
      personId: true,
      bookingId: true,
      day: true,
      method: true,
      checkedInAt: true,
      deletedAt: true,
      activity: { select: { name: true } },
      passUse: { select: { allowance: { select: { pass: { select: { product: { select: { name: true } } } } } } } },
      membership: { select: { product: { select: { name: true } } } },
    },
    orderBy: [{ checkedInAt: 'asc' }, { id: 'asc' }],
  })
  const benefitCards = await tx.benefitCardUse.findMany({
    where: { booking: { bookerProfileId: { in: profileIds } } },
    select: {
      bookingId: true,
      cardsDeclared: true,
      minutesPerCard: true,
      cardsUsed: true,
      coveredMinutes: true,
      coveredMinor: true,
      confirmedAt: true,
      provider: { select: { name: true } },
    },
    orderBy: { id: 'asc' },
  })
  const watches = await tx.bookingWatch.findMany({
    where: { customerProfileId: { in: profileIds }, deletedAt: Prisma.skip },
    select: {
      date: true,
      part: true,
      notifiedAt: true,
      createdAt: true,
      deletedAt: true,
      activity: { select: { name: true } },
    },
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
  })
  const notifications = await tx.notificationOutbox.findMany({
    where: { recipientProfileId: { in: profileIds } },
    select: { kind: true, status: true, outcome: true, sendAfter: true, sentAt: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })

  const lines = orders.flatMap((order) => order.lines)
  return {
    bookings: bookings.map(({ activity, resource, participants, ...booking }) => ({
      ...booking,
      activityName: activity.name,
      courtName: resource.name,
      participantPersonIds: participants.map((participant) => participant.personId),
      lines: lines.filter((line) => line.bookingId === booking.id),
    })),
    orders,
    attendance: attendance.map(({ day, activity, passUse, membership, ...row }) => ({
      ...row,
      day: toLocalDate(day),
      activityName: activity?.name ?? null,
      passName: passUse?.allowance.pass.product.name ?? null,
      membershipName: membership?.product.name ?? null,
    })),
    benefitCards: benefitCards.map(({ provider, ...use }) => ({ ...use, providerName: provider.name })),
    watches: watches.map(({ activity, date, ...watch }) => ({
      ...watch,
      activityName: activity.name,
      date: toLocalDate(date),
    })),
    notifications,
  }
}
