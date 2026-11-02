import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { ConfigScope } from '../../tenancy/config-scope'
import { allocateCards, CourtCoverage, CoverageCourt, coverageOf, maxCards } from '../coverage/card-coverage'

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
  id: number
  bookingId: string
  providerId: string
  providerName: string
  /** The calendar's mark, up to 3 characters. */
  providerMark: string
  cardsDeclared: number
  minutesPerCard: number
  cardsUsed: number | null
  coveredMinor: number | null
}

/** What the desk sent for a booking: the scheme and the number of cards it verified (design §4.2). */
export interface DeskCardEntry {
  providerId: string
  cardsUsed: number
}

/** A check-in's card count on one booking, checked and computed, not yet written (design §5.4). */
export interface UseConfirmation {
  /** The pending use it confirms; null for a card first shown at the desk. */
  useId: number | null
  bookingId: string
  providerId: string
  cardsDeclared: number
  minutesPerCard: number
  coverage: CourtCoverage
}

/** What the booking's event records, and what the settlement is told. */
export interface ConfirmedUse {
  providerId: string
  cardsDeclared: number
  cardsUsed: number
  coveredMinor: number
}

/** What an undo took back. */
export interface RevertedUse {
  providerId: string
  coveredMinor: number
}

const conflict = (code: ErrorCodeEnum, message: string, details?: string[]) =>
  new AppException(HttpStatus.CONFLICT, code, message, details)

const notApplicable = () =>
  conflict(ErrorCodeEnum.BENEFIT_NOT_APPLICABLE, 'This benefit card cannot be used on this booking.')

const notCovered = () => conflict(ErrorCodeEnum.BENEFIT_NOT_COVERED, 'This benefit card does not cover this activity.')

const tooMany = (most: number) =>
  conflict(ErrorCodeEnum.BENEFIT_CARDS_TOO_MANY, 'This booking needs fewer benefit cards.', [String(most)])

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
  constructor(
    private readonly scope: ConfigScope,
    private readonly centres: CentreContextStore,
  ) {}

  /** The enabled schemes that cover the activity, by name; none with Benefit cards off (centre modules design §7.3). */
  async offers(tx: TenantTx, activityId: string): Promise<BenefitOffer[]> {
    if (!this.centres.modules().benefitCards) return []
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
   * that is off, under a module that is off, or does not cover the activity → 409 BENEFIT_NOT_COVERED; more cards than the courts need → 409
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
    const enabled = provider.enabled && this.centres.modules().benefitCards
    const minutesPerCard = enabled ? provider.coverage[0]?.minutesPerCard : undefined
    if (minutesPerCard === undefined) throw notCovered()
    const most = input.courts.reduce((total, court) => total + maxCards(court.minutes, minutesPerCard), 0)
    if (input.cards > most) throw tooMany(most)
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
    {
      order,
      centreId,
      updatedBy,
    }: {
      order: Pick<OrderCoverage, 'providerId' | 'minutesPerCard'> & {
        courts: readonly { bookingId: string | null; cards: number }[]
      }
      centreId: string
      updatedBy: string | null
    },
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
        id: true,
        bookingId: true,
        providerId: true,
        cardsDeclared: true,
        minutesPerCard: true,
        cardsUsed: true,
        coveredMinor: true,
        provider: { select: { name: true, mark: true } },
      },
    })
    return new Map(
      rows.map(({ provider, ...use }): [string, BenefitUse] => [
        use.bookingId,
        { ...use, providerName: provider.name, providerMark: provider.mark },
      ]),
    )
  }

  /**
   * The rules of design §5.4 for one booking of a desk check-in, before anything is written. A pending use needs an
   * entry under its own provider and keeps its snapshot, so a scheme turned off or a coverage cleared since never
   * touches it (XC-26). A card first shown at the desk needs a booking with nothing settled and a scheme on offer now.
   * Answers null when there is nothing to write. A foreign provider is a 404 (XC-3).
   */
  async planConfirmation(
    tx: TenantTx,
    input: { activityId: string; court: CoverageCourt; use: BenefitUse | null; entry: DeskCardEntry | null },
  ): Promise<UseConfirmation | null> {
    const { activityId, court, use, entry } = input
    const bookingId = court.bookingId
    if (bookingId === null) throw new Error('A desk confirmation needs a booking.')
    if (entry === null) {
      if (use?.cardsUsed === null)
        throw conflict(ErrorCodeEnum.BENEFIT_CARDS_UNCONFIRMED, 'The benefit cards of this booking need confirming.', [
          bookingId,
        ])
      return null
    }
    await tx.benefitProvider.findUniqueOrThrow({ where: { id: entry.providerId }, select: { id: true } })
    if (use === null && entry.cardsUsed === 0) return null
    if (use !== null && use.providerId !== entry.providerId) throw notApplicable()
    const minutesPerCard = use?.minutesPerCard ?? (await this.minutesToAdd(tx, activityId, court, entry.providerId))
    const most = maxCards(court.minutes, minutesPerCard)
    if (entry.cardsUsed > most) throw tooMany(most)
    return {
      useId: use?.id ?? null,
      bookingId,
      providerId: entry.providerId,
      cardsDeclared: use?.cardsDeclared ?? 0,
      minutesPerCard,
      coverage: coverageOf(court, entry.cardsUsed, minutesPerCard),
    }
  }

  /**
   * Writes a planned confirmation: a pending use only while it is pending, or a new row with no cards declared. Null
   * when the pending use was confirmed first. A second new row for the booking is the caller's P2002 (ADR-0042).
   */
  async confirm(
    tx: TenantTx,
    plan: UseConfirmation,
    actor: { centreId: string; staffId: string; now: Date; updatedBy: string },
  ): Promise<ConfirmedUse | null> {
    const { coverage } = plan
    const confirmation = {
      cardsUsed: coverage.cards,
      coveredMinutes: coverage.coveredMinutes,
      coveredMinor: coverage.coveredMinor,
      confirmedAt: actor.now,
      confirmedByStaffId: actor.staffId,
      updatedBy: actor.updatedBy,
    }
    if (plan.useId === null)
      await tx.benefitCardUse.create({
        data: {
          ...confirmation,
          centreId: actor.centreId,
          bookingId: plan.bookingId,
          providerId: plan.providerId,
          cardsDeclared: 0,
          minutesPerCard: plan.minutesPerCard,
        },
      })
    else {
      const { count } = await tx.benefitCardUse.updateMany({
        where: { id: plan.useId, cardsUsed: null },
        data: confirmation,
      })
      if (count === 0) return null
    }
    return {
      providerId: plan.providerId,
      cardsDeclared: plan.cardsDeclared,
      cardsUsed: coverage.cards,
      coveredMinor: coverage.coveredMinor,
    }
  }

  /**
   * An undo clears the confirmation in the undo's transaction (design §2.5): the use is pending again, and a card first
   * shown at the desk leaves no row, the event keeping what happened. Null when nothing was confirmed.
   */
  async revert(tx: TenantTx, bookingId: string, updatedBy: string): Promise<RevertedUse | null> {
    const use = await tx.benefitCardUse.findFirst({
      where: { bookingId, cardsUsed: { not: null } },
      select: { id: true, providerId: true, cardsDeclared: true, coveredMinor: true },
    })
    if (use === null) return null
    if (use.cardsDeclared === 0) await tx.benefitCardUse.delete({ where: { id: use.id } })
    else
      await tx.benefitCardUse.update({
        where: { id: use.id },
        data: {
          cardsUsed: null,
          coveredMinutes: null,
          coveredMinor: null,
          confirmedAt: null,
          confirmedByStaffId: null,
          updatedBy,
        },
      })
    return { providerId: use.providerId, coveredMinor: use.coveredMinor ?? 0 }
  }

  /**
   * A move changed the booking's length (design §5.5): the declared cards never exceed what the new time needs, and a
   * longer booking keeps them. Null when nothing changed; a checked-in booking cannot be moved, so no confirmed use is.
   */
  async bookingMoved(
    tx: TenantTx,
    { bookingId, minutes, updatedBy }: { bookingId: string; minutes: number; updatedBy: string },
  ): Promise<{ providerId: string; from: number; to: number } | null> {
    const use = await tx.benefitCardUse.findFirst({
      where: { bookingId, cardsUsed: null },
      select: { id: true, providerId: true, cardsDeclared: true, minutesPerCard: true },
    })
    if (use === null) return null
    const to = Math.min(use.cardsDeclared, maxCards(minutes, use.minutesPerCard))
    if (to === use.cardsDeclared) return null
    await tx.benefitCardUse.update({ where: { id: use.id }, data: { cardsDeclared: to, updatedBy } })
    return { providerId: use.providerId, from: use.cardsDeclared, to }
  }

  /** A card first shown at the desk: nothing settled, something to cover, and the scheme on offer as it is now. */
  private async minutesToAdd(
    tx: TenantTx,
    activityId: string,
    court: CoverageCourt,
    providerId: string,
  ): Promise<number> {
    if (court.settledByOthersMinor > 0 || court.totalMinor <= 0) throw notApplicable()
    const offer = (await this.offers(tx, activityId)).find((candidate) => candidate.providerId === providerId)
    if (offer === undefined) throw notCovered()
    return offer.minutesPerCard
  }
}
