import { INestApplication } from '@nestjs/common'
import { randomBytes } from 'node:crypto'
import request from 'supertest'

import { FeeKind, Prisma, TimeUnit } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import { BOOKINGS_PATH, CONFIRM_PATH, ORDERS_PATH } from '../../src/booking/config'
import { LocalDate } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { getAuthHeader } from './auth.utils'
import { freeSlot, jihAt } from './booking.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from './centre.utils'

export const JIH = CENTRE_IDS.jih
/** The seeded courts (prisma/seed/catalogue.seed.ts): `ca7a0000-…-0000000200nn`; Squash has Kurt 1–6. */
export const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
export const UNKNOWN_BOOKING = '00000000-0000-4000-8000-00000000dead'

/** The time a customer holds: Squash on `court(resource)` at `time` of the jih date. */
export const squashAt = (resource: number, date: LocalDate, time: string, minutes = 60) => ({
  activityId: CATALOGUE_IDS.activities.squash,
  resourceIds: [court(resource)],
  startsAt: jihAt(date, time).toISOString(),
  minutes,
})

/**
 * The app of the T5 specs: the test centres, identities, catalogue and pricing seeded, pay later for Členové
 * (test-customer) and for Jana by the trusted flag (BKG-5); test-customer-watch has neither.
 */
export async function bookingSpecApp(
  metadata?: Parameters<typeof createTestApp>[0],
): Promise<{ app: INestApplication; db: ExtendedPrismaClient }> {
  const app = await createTestApp(metadata)
  const db = await seedTestCentres(app)
  await seedBookingSpec(db)
  return { app, db }
}

export async function seedBookingSpec(db: ExtendedPrismaClient): Promise<void> {
  await seedIdentities(db)
  await seedCatalogue(db)
  await seedPricing(db)
  await inCentre(db, JIH, async (tx) => {
    await tx.customerGroup.update({ where: { id: PRICING_IDS.groups.clenove }, data: { payLaterAllowed: true } })
    await tx.customerProfile.update({ where: { id: PEOPLE_IDS.jihTrusted }, data: { trustedPayLater: true } })
  })
}

/** The first booking of a hold answer (design §18.3: an order of N courts). */
export const heldBookingId = (res: request.Response): string =>
  (res.body as { bookings: { id: string }[] }).bookings[0]?.id ?? ''

/** A booking through the api: hold, then confirm its order with pay later at the quoted fingerprint; its id. */
export async function bookViaApi(
  app: INestApplication,
  identity: TestUsername,
  body: ReturnType<typeof squashAt>,
): Promise<string> {
  const server = app.getHttpServer()
  const held = await request(server)
    .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
    .set(getAuthHeader(identity))
    .send(body)
  expect({ status: held.status, body: held.status === 201 ? null : held.body }).toEqual({ status: 201, body: null })
  const orderId = held.body.orderId as string
  const confirmed = await request(server)
    .post(centreUrl('jih', `/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/${CONFIRM_PATH}`))
    .set(getAuthHeader(identity))
    .send({
      remainder: 'pay_later',
      addOns: [],
      expectedFingerprint: held.body.price.fingerprint,
      acceptTermsVersion: null,
    })
  expect({ status: confirmed.status, body: confirmed.status === 200 ? null : confirmed.body }).toEqual({
    status: 200,
    body: null,
  })
  return heldBookingId(held)
}

type TierInput = Omit<Prisma.CancellationTierCreateManyInput, 'centreId' | 'policyId'>

/** The tiers of jih's seeded policy (design §10): < 24 h 25 %, < 12 h 50 %, < 6 h 75 %, no-show 100 %. */
export const JIH_TIERS: readonly TierInput[] = [
  { beforeStart: 24, beforeStartUnit: TimeUnit.hours, feeKind: FeeKind.percent, feeValue: 2500, noShow: false },
  { beforeStart: 12, beforeStartUnit: TimeUnit.hours, feeKind: FeeKind.percent, feeValue: 5000, noShow: false },
  { beforeStart: 360, beforeStartUnit: TimeUnit.minutes, feeKind: FeeKind.percent, feeValue: 7500, noShow: false },
  { beforeStart: null, beforeStartUnit: null, feeKind: FeeKind.percent, feeValue: 10000, noShow: true },
]

/** Replaces the tiers of jih's current policy (a fixture: the rules screen would write a new version). */
export async function setJihTiers(tx: OwnerTx, tiers: readonly TierInput[]): Promise<void> {
  const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null } })
  await tx.cancellationTier.deleteMany({ where: { policyId: policy.id } })
  await tx.cancellationTier.createMany({
    data: tiers.map((tier) => ({ ...tier, centreId: JIH, policyId: policy.id })),
  })
}

/** Every test starts with free courts: the bookings of the previous one are cancelled (no constraint on those). */
export const freeTheCourts = (tx: OwnerTx) =>
  tx.booking.updateMany({
    where: { centreId: JIH, status: { notIn: ['cancelled', 'expired'] } },
    data: { status: 'cancelled', holdExpiresAt: null },
  })

/** XC-3: each call answers the plain 404 (another customer's id is as unknown as a made-up one). */
export async function expectNotFound(calls: readonly (() => request.Test)[], message: string): Promise<void> {
  for (const call of calls) {
    const res = await call()
    expect({ status: res.status, body: res.body }).toEqual({
      status: 404,
      body: { statusCode: 404, code: 'NOT_FOUND', message },
    })
  }
}

/**
 * A multi-court order (design §18.5) written as the owner, as T3b's `POST /bookings { resourceIds }` writes it: one
 * order, one confirmed booking per court for the same window, each with its own court-time line, one charge part. The
 * window is the asked one when every court is free then, else the first one after it that is (`freeSlot`).
 */
export async function ownerOrder(
  tx: OwnerTx,
  input: { profileId: string; courts: readonly number[]; startsAt: Date; endsAt: Date; lineMinor: number },
): Promise<{ orderId: string; bookingIds: string[] }> {
  const { startsAt, endsAt } = await freeSlot(tx, {
    centreId: JIH,
    resourceIds: input.courts.map(court),
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    status: 'confirmed_unpaid',
  })
  const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null } })
  const order = await tx.order.create({
    data: {
      centreId: JIH,
      customerProfileId: input.profileId,
      currency: 'CZK',
      dueParts: {
        create: [{ seq: 1, purpose: 'charge', amountMinor: input.lineMinor * input.courts.length, dueAt: endsAt }],
      },
    },
    select: { id: true },
  })
  const bookingIds: string[] = []
  for (const n of input.courts) {
    const booking = await tx.booking.create({
      data: {
        centreId: JIH,
        resourceId: court(n),
        activityId: CATALOGUE_IDS.activities.squash,
        orderId: order.id,
        bookerProfileId: input.profileId,
        cancellationPolicyId: policy.id,
        status: 'confirmed_unpaid',
        source: 'online',
        startsAt,
        endsAt,
        payLater: true,
        qrToken: randomBytes(32).toString('base64url'),
        orderLines: {
          create: [
            {
              orderId: order.id,
              kind: 'court_time',
              quantity: 60,
              unitPriceMinor: input.lineMinor,
              amountMinor: input.lineMinor,
              vatRateBp: 2100,
            },
          ],
        },
      },
      select: { id: true },
    })
    bookingIds.push(booking.id)
  }
  return { orderId: order.id, bookingIds }
}
