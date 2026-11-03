import { INestApplication } from '@nestjs/common'
import { randomBytes } from 'node:crypto'

import {
  BookingEventKind,
  BookingOrigin,
  BookingStatus,
  Currency,
  DuePartPurpose,
  FeeKind,
  OrderLineKind,
} from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createCustomerTestApp } from '../customer/customer-app'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { postFixtureLedger } from '../utils/ledger.utils'

export const JIH = CENTRE_IDS.jih
const SQUASH = CATALOGUE_IDS.activities.squash
const KURT_4 = CATALOGUE_IDS.resources.squashKurt4
/** One hour of Squash on Kurt 4 at the fixtures' price: 300 Kč. */
const PRICE_MINOR = 30_000
/** jih's BKG-7 rule as the booking seed sets it: 2 strikes in 90 days, unless 1 000 Kč of credit. */
export const LIMIT_RULE = { lateCancelLimitCount: 2, lateCancelPeriodDays: 90, lateCancelDepositMinor: 100_000 }
const HOUR_MS = 3_600_000

/**
 * The seeded centres, identities, catalogue and pricing (Eva Svobodová, the groups, her Studenti membership), plus
 * jih's BKG-7 rule and its cancellation tiers as the booking seed writes them (< 24 h 25 %, < 12 h 50 %, < 6 h 75 %,
 * no-show 100 %).
 */
export async function createCardTestApp(): Promise<{ app: INestApplication; db: ExtendedPrismaClient }> {
  const { app, db } = await createCustomerTestApp()
  await seedCatalogue(db)
  await seedPricing(db)
  await inCentre(db, JIH, async (tx) => {
    await tx.centreSettings.update({ where: { centreId: JIH }, data: LIMIT_RULE })
    const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { archivedAt: null } })
    await tx.cancellationTier.updateMany({ where: { policyId: policy.id, noShow: true }, data: { feeValue: 10_000 } })
    await tx.cancellationTier.createMany({
      data: [2500, 5000, 7500].map((feeValue, i) => ({
        centreId: JIH,
        policyId: policy.id,
        beforeStart: [24, 12, 6][i],
        beforeStartUnit: 'hours' as const,
        feeKind: FeeKind.percent,
        feeValue,
      })),
    })
  })
  return { app, db }
}

export interface CardBookingInput {
  profileId: string
  startsAt: Date
  status: BookingStatus
  minutes?: number
  priceMinor?: number
  payLater?: boolean
  origin?: BookingOrigin
  holdExpiresAt?: Date | null
  /** It reached `confirmed_paid` once: its price is settled by a real payment. */
  paid?: boolean
  /** A cancellation or no-show fee (a strike at `at`); `due` writes its `fee` due part for the part not settled. */
  fee?: { kind: 'cancellation_fee' | 'no_show_fee'; amountMinor: number; dueMinor: number | null; at: Date }
}

/**
 * A Squash booking on Kurt 4 as the booking code leaves it: its order, the court-time line, the charge due at the end,
 * the `created` event, `confirmed_paid` when paid, a fee with its line, due part and strike event, and its postings.
 */
export async function cardBooking(
  tx: OwnerTx,
  input: CardBookingInput,
): Promise<{ bookingId: string; orderId: string }> {
  const priceMinor = input.priceMinor ?? PRICE_MINOR
  const { startsAt, endsAt } = await freeKurt4Slot(tx, input)
  const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null } })
  const order = await tx.order.create({
    data: { centreId: JIH, customerProfileId: input.profileId, currency: Currency.CZK },
    select: { id: true },
  })
  const booking = await tx.booking.create({
    data: {
      centreId: JIH,
      resourceId: KURT_4,
      activityId: SQUASH,
      orderId: order.id,
      bookerProfileId: input.profileId,
      cancellationPolicyId: policy.id,
      status: input.status,
      source: 'online',
      origin: input.origin ?? BookingOrigin.native,
      startsAt,
      endsAt,
      holdExpiresAt: input.holdExpiresAt ?? null,
      payLater: input.payLater ?? false,
      qrToken: randomBytes(32).toString('base64url'),
    },
    select: { id: true },
  })
  const line = { centreId: JIH, orderId: order.id, bookingId: booking.id, quantity: 1, vatRateBp: 2100 }
  await tx.orderLine.create({
    data: { ...line, kind: OrderLineKind.court_time, unitPriceMinor: priceMinor, amountMinor: priceMinor },
  })
  await tx.orderDuePart.create({
    data: {
      centreId: JIH,
      orderId: order.id,
      seq: 1,
      purpose: DuePartPurpose.charge,
      amountMinor: priceMinor,
      dueAt: endsAt,
    },
  })
  const event = { centreId: JIH, bookingId: booking.id, actorKind: 'system' as const }
  await tx.bookingEvent.create({ data: { ...event, kind: BookingEventKind.created, toStatus: input.status } })
  if (input.paid)
    await tx.bookingEvent.create({
      data: { ...event, kind: BookingEventKind.status_changed, toStatus: BookingStatus.confirmed_paid },
    })
  const { fee } = input
  if (fee) {
    await tx.orderLine.create({
      data: { ...line, kind: fee.kind, unitPriceMinor: fee.amountMinor, amountMinor: fee.amountMinor },
    })
    if (fee.dueMinor !== null)
      await tx.orderDuePart.create({
        data: {
          centreId: JIH,
          orderId: order.id,
          seq: 2,
          purpose: DuePartPurpose.fee,
          amountMinor: fee.dueMinor,
          dueAt: fee.at,
        },
      })
    await tx.bookingEvent.create({
      data: {
        ...event,
        kind: BookingEventKind.status_changed,
        toStatus: fee.kind === 'no_show_fee' ? BookingStatus.no_show : BookingStatus.cancelled,
        limitStrike: true,
        createdAt: fee.at,
      },
    })
  }
  await postFixtureLedger(tx, [booking.id])
  return { bookingId: booking.id, orderId: order.id }
}

/** The statuses `booking_no_overlap` ignores: a booking in one of them holds no court time. */
const FREE_STATUSES: BookingStatus[] = [BookingStatus.cancelled, BookingStatus.expired]

/**
 * The asked slot when Kurt 4 is free then, else the first free one after it. A booking that holds court time (any
 * status but cancelled/expired, not imported history) must not overlap another one (`booking_no_overlap`), and callers
 * pick random or fixed times that a seed row or an earlier fixture can already occupy. A slot that holds no court time
 * is never moved.
 */
async function freeKurt4Slot(tx: OwnerTx, input: CardBookingInput): Promise<{ startsAt: Date; endsAt: Date }> {
  const length = (input.minutes ?? 60) * 60_000
  let startsAt = input.startsAt
  const holdsCourt = !FREE_STATUSES.includes(input.status) && input.origin !== BookingOrigin.imported_history
  if (!holdsCourt) return { startsAt, endsAt: new Date(startsAt.getTime() + length) }
  for (;;) {
    const endsAt = new Date(startsAt.getTime() + length)
    const clash = await tx.booking.findFirst({
      where: {
        centreId: JIH,
        resourceId: KURT_4,
        status: { notIn: FREE_STATUSES },
        origin: { not: BookingOrigin.imported_history },
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
      },
      orderBy: { endsAt: 'desc' },
      select: { endsAt: true },
    })
    if (!clash) return { startsAt, endsAt }
    startsAt = clash.endsAt
  }
}

/** A desk profile at jih with its self person. */
export async function deskProfile(
  tx: OwnerTx,
  input: { firstName: string; lastName: string; phoneE164: string | null; createdAt?: Date },
): Promise<string> {
  const profile = await tx.customerProfile.create({
    data: {
      centreId: JIH,
      phoneE164: input.phoneE164,
      language: 'cs',
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    },
    select: { id: true },
  })
  await tx.person.create({
    data: { centreId: JIH, customerProfileId: profile.id, firstName: input.firstName, lastName: input.lastName },
  })
  return profile.id
}

/** `hours` after `base`. */
export const plusHours = (base: Date, hours: number): Date => new Date(base.getTime() + hours * HOUR_MS)
