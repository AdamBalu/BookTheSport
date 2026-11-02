import { Injectable } from '@nestjs/common'

import { BookingOrigin, BookingStatus } from '../../../generated/prisma'
import {
  countedItem,
  ModuleLiveItem,
  ModuleLiveKindEnum,
  ModuleLiveSource,
  TenantTx,
} from '../../platform/centres/module-live.port'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { UPCOMING_STATUSES } from '../personal-data/booking-personal-data'

const NOT_HISTORY = { origin: { not: BookingOrigin.imported_history }, deletedAt: null }

/** Ended and not closed: what only the desk or the sweep can close (centre modules design §5). */
const UNCLOSED_STATUSES: BookingStatus[] = [
  BookingStatus.confirmed_unpaid,
  BookingStatus.confirmed_paid,
  BookingStatus.checked_in,
]

/** Rezervace: bookings still to come, ended ones not closed, and what the desk's "Nezaplaceno" lists. */
@Injectable()
export class BookingModuleLive implements ModuleLiveSource {
  readonly module = CentreModuleEnum.RESERVATIONS

  constructor(private readonly ledger: LedgerService) {}

  async live(tx: TenantTx, now: Date): Promise<ModuleLiveItem[]> {
    const upcoming = await tx.booking.count({
      where: { ...NOT_HISTORY, status: { in: UPCOMING_STATUSES }, endsAt: { gt: now } },
    })
    const open = await tx.booking.count({
      where: { ...NOT_HISTORY, status: { in: UNCLOSED_STATUSES }, endsAt: { lte: now } },
    })
    // One row is enough: the page's total counts them all.
    const { total } = await this.ledger.openItems(tx, now, { take: 1, skip: 0 })
    return [
      ...countedItem(ModuleLiveKindEnum.UPCOMING_BOOKINGS, upcoming),
      ...countedItem(ModuleLiveKindEnum.OPEN_BOOKINGS, open),
      ...countedItem(ModuleLiveKindEnum.UNPAID_ITEMS, total),
    ]
  }
}
