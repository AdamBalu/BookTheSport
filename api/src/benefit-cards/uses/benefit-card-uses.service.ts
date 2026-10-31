import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { ConfigScope } from '../../tenancy/config-scope'
import { allocateCards, CourtCoverage, CoverageCourt, maxCards } from '../coverage/card-coverage'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** A scheme a new booking of an activity can use: enabled, with a coverage row (design §2.1). */
export interface BenefitOffer {
  providerId: string
  providerName: string
  minutesPerCard: number
}

/** One number of cards over an order's courts, allocated in the order given (design §2.3). */
export interface OrderCoverage {
  providerId: string
  providerName: string
  minutesPerCard: number
  /** Σ `maxCards` of the courts. */
  maxCards: number
  cards: number
  coveredMinor: number
  remainderMinor: number
  courts: CourtCoverage[]
}

/** A booking's use as its readers see it: the snapshot and, once checked in, the confirmation (design §5.2). */
export interface BenefitUse {
  bookingId: string
  providerId: string
  providerName: string
  cardsDeclared: number
  minutesPerCard: number
  cardsUsed: number | null
  coveredMinor: number | null
}

interface OrderCoverageInput {
  activityId: string
  providerId: string
  cards: number
  courts: readonly CoverageCourt[]
}

/**
 * The benefit card uses (benefit-cards design §5.2): what a scheme offers, what cards cover, and the use rows. It owns
 * the benefit tables and never writes a booking; booking builds the courts and calls it in its own transaction.
 */
@Injectable()
export class BenefitCardUsesService {
  constructor(private readonly scope: ConfigScope) {}

  /** The enabled schemes that cover the activity, by name. */
  async offers(tx: TenantTx, activityId: string): Promise<BenefitOffer[]> {
    const rows = await tx.benefitCoverage.findMany({
      where: { activityId, provider: { enabled: true } },
      select: { minutesPerCard: true, provider: { select: { id: true, name: true } } },
      orderBy: [{ provider: { name: 'asc' } }, { providerId: 'asc' }],
    })
    return rows.map(({ minutesPerCard, provider }) => ({
      providerId: provider.id,
      providerName: provider.name,
      minutesPerCard,
    }))
  }

  /**
   * What the cards cover on the courts, at the coverage as it is now. An unknown or foreign provider → 404 (XC-3); one
   * that is off or does not cover the activity → 409 BENEFIT_NOT_COVERED; more cards than the courts need → 409
   * BENEFIT_CARDS_TOO_MANY [maxCards].
   */
  async coverageOfOrder(tx: TenantTx, input: OrderCoverageInput): Promise<OrderCoverage> {
    const provider = await tx.benefitProvider.findUniqueOrThrow({
      where: { id: input.providerId },
      select: {
        id: true,
        name: true,
        enabled: true,
        coverage: { where: { activityId: input.activityId }, select: { minutesPerCard: true } },
      },
    })
    const minutesPerCard = provider.enabled ? provider.coverage[0]?.minutesPerCard : undefined
    if (minutesPerCard === undefined)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.BENEFIT_NOT_COVERED,
        'This benefit card does not cover this activity.',
      )
    const most = input.courts.reduce((total, court) => total + maxCards(court.minutes, minutesPerCard), 0)
    if (input.cards > most)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.BENEFIT_CARDS_TOO_MANY,
        'This booking needs fewer benefit cards.',
        [String(most)],
      )
    const courts = allocateCards(input.courts, input.cards, minutesPerCard)
    return {
      providerId: provider.id,
      providerName: provider.name,
      minutesPerCard,
      maxCards: most,
      cards: input.cards,
      coveredMinor: courts.reduce((total, court) => total + court.coveredMinor, 0),
      remainderMinor: courts.reduce((total, court) => total + court.remainderMinor, 0),
      courts,
    }
  }

  /**
   * `coverageOfOrder` for a declaration, read under the shared configuration lock (design §2.6): check-in cannot turn
   * off between this read and the use rows. Taken before any booking is written, so it never waits on the exclusive
   * lock while holding a booking row.
   */
  async coverageToDeclare(tx: TenantTx, input: OrderCoverageInput): Promise<OrderCoverage> {
    await this.scope.lockShared()
    return this.coverageOfOrder(tx, input)
  }

  /**
   * One use per booking the cards reach, with the snapshot of `minutesPerCard` (XC-26). A court whose share is 0 has no
   * use: no card was declared for it, so it is an ordinary pay-later booking, and a card can still be added at the desk.
   */
  async declare(
    tx: TenantTx,
    { order, centreId, updatedBy }: { order: OrderCoverage; centreId: string; updatedBy: string },
  ): Promise<void> {
    await tx.benefitCardUse.createMany({
      data: order.courts.flatMap((court) =>
        court.bookingId === null || court.cards === 0
          ? []
          : [
              {
                centreId,
                bookingId: court.bookingId,
                providerId: order.providerId,
                cardsDeclared: court.cards,
                minutesPerCard: order.minutesPerCard,
                updatedBy,
              },
            ],
      ),
    })
  }

  /** The uses of the bookings, keyed by booking; a booking without one is not a key. */
  async usesOf(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, BenefitUse>> {
    if (bookingIds.length === 0) return new Map()
    const rows = await tx.benefitCardUse.findMany({
      where: { bookingId: { in: [...bookingIds] } },
      select: {
        bookingId: true,
        providerId: true,
        cardsDeclared: true,
        minutesPerCard: true,
        cardsUsed: true,
        coveredMinor: true,
        provider: { select: { name: true } },
      },
    })
    return new Map(
      rows.map(({ provider, ...use }): [string, BenefitUse] => [
        use.bookingId,
        { ...use, providerName: provider.name },
      ]),
    )
  }
}
