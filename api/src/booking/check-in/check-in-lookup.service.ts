import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { DataAccessKind, Prisma } from '../../../generated/prisma'
import { PersonalDataAccessService } from '../../audit/personal-data-access.service'
import { BenefitCardUsesService } from '../../benefit-cards/uses/benefit-card-uses.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { ProductsTenders } from '../../products/tenders/products-tenders.service'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { CheckInLookupDto, CheckInViewDto } from './check-in.dto'
import { CheckInViaEnum } from './check-in.enum'
import { currentCheckInMode } from './check-in-mode'
import { CheckInFindings } from './check-in-reasons.port'
import { CheckInReasonsService, checkInSubjectOf } from './check-in-reasons.service'
import { CheckInModeValue, checkInState } from './check-in-rules'
import { CHECK_IN_VIEW_SELECT, CheckInViewCards, CheckInViewMapper, CheckInViewRow } from './check-in-view.mapper'

/** The centre's current mode; `off` is 409 CHECK_IN_OFF for every check-in route (the screen shows the off state). */
export async function activeCheckInMode(tx: TenantTx): Promise<CheckInModeValue> {
  const checkInMode = await currentCheckInMode(tx)
  if (checkInMode === 'off')
    throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CHECK_IN_OFF, 'Check-in is switched off at this centre.')
  return checkInMode
}

/**
 * The check-in view (check-in design §5.2; CHK-2, STU-1, XC-16): a booking found by its QR or picked at the desk, as it
 * is now, with what needs the desk. Opening it is a logged personal-data view (`booking_view`).
 */
@Injectable()
export class CheckInLookupService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly centres: CentreContextStore,
    private readonly products: ProductsTenders,
    private readonly reasons: CheckInReasonsService,
    private readonly dataAccess: PersonalDataAccessService,
    private readonly mapper: CheckInViewMapper,
    private readonly benefitCards: BenefitCardUsesService,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
  ) {}

  /** `POST /reception/check-ins/lookup`: one snapshot, then the view is logged in the same transaction. */
  @Transactional()
  async lookup(body: CheckInLookupDto): Promise<CheckInViewDto> {
    const tx = this.txHost.tx
    const mode = await activeCheckInMode(tx)
    const scanned = body.qr !== undefined
    const where: Prisma.BookingWhereInput = scanned ? { qrToken: body.qr } : { id: body.bookingId }
    const view = await this.view(tx, where, scanned ? CheckInViaEnum.QR : CheckInViaEnum.MANUAL, mode, new Date())
    await this.dataAccess.recordView(tx, view.customer.id, DataAccessKind.booking_view)
    return view
  }

  /** The view of a booking at `now`, without logging it. An unknown, soft-deleted or foreign one is a 404 (XC-3). */
  async view(
    tx: TenantTx,
    where: Prisma.BookingWhereInput,
    via: CheckInViaEnum,
    mode: CheckInModeValue,
    now: Date,
  ): Promise<CheckInViewDto> {
    const { timezone } = this.centre()
    const row = await tx.booking.findFirstOrThrow({
      where: { ...where, deletedAt: null },
      select: CHECK_IN_VIEW_SELECT,
    })
    // A booking no longer taking place owes no court price and needs nothing of the desk (customer-booking §18.5).
    const active = checkInState(row, mode, now).reason !== 'not_active'
    const evaluated = active ? await this.reasons.evaluate(tx, [checkInSubjectOf(row, timezone)], now) : null
    const findings: CheckInFindings = evaluated?.get(row.id) ?? { reasons: [], confirmations: [] }
    const cards = active ? await this.cardsOf(tx, row) : null
    const passUse = (await this.products.passUsesOf(tx, [row.id])).get(row.id) ?? null
    return this.mapper.toDto(row, { findings, passUse, cards, mode, via, timezone, now })
  }

  /** The uses and settlements of the order's courts, and what its activity offers now (benefit-cards design §4.3). */
  private async cardsOf(tx: TenantTx, row: CheckInViewRow): Promise<CheckInViewCards> {
    const ids = row.order.bookings.map((booking) => booking.id)
    return {
      uses: await this.benefitCards.usesOf(tx, ids),
      offers: await this.benefitCards.offers(tx, row.activityId),
      settled: await this.settlement.settledByBooking(tx, ids),
    }
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A check-in route ran without a resolved centre.')
    return centre
  }
}
