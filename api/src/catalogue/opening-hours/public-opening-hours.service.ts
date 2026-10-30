import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { AvailabilityService } from '../availability/availability.service'
import { addDays, fromLocalDate, todayIn } from '../availability/local-time'
import { PublicOpeningHoursDto } from './public-opening-hours.dto'
import { PublicOpeningHoursMapper } from './public-opening-hours.mapper'

/** Design §4: the card lists centre exceptions starting within this many days of today, … */
const EXCEPTIONS_AHEAD_DAYS = 90
/** … and at most this many of them. */
const EXCEPTIONS_MAX = 10

@Injectable()
export class PublicOpeningHoursService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly centres: CentreContextStore,
    private readonly availability: AvailabilityService,
    private readonly mapper: PublicOpeningHoursMapper,
  ) {}

  /** Runs in the request's tenant transaction: today, the week and the exceptions are one snapshot of the centre. */
  async get(): Promise<PublicOpeningHoursDto> {
    const centre = this.centres.get()
    if (!centre) throw new Error('The public hours need a resolved centre (CentreScope required).')
    const today = todayIn(centre.timezone)
    const day = await this.availability.centreDay(this.txHost.tx, today)
    const week = await this.availability.centreWeek(this.txHost.tx, today)
    // Centre-level rows only. Explicit deletedAt: the soft-delete extension filters top-level reads only (T1 review).
    const exceptions = await this.txHost.tx.openingException.findMany({
      where: {
        deletedAt: null,
        resourceId: null,
        dateTo: { gte: fromLocalDate(today) },
        dateFrom: { lte: fromLocalDate(addDays(today, EXCEPTIONS_AHEAD_DAYS)) },
      },
      select: { kind: true, dateFrom: true, dateTo: true, opensMinute: true, closesMinute: true, reason: true },
      orderBy: [{ dateFrom: 'asc' }, { id: 'asc' }],
      take: EXCEPTIONS_MAX,
    })
    return this.mapper.mapPublicOpeningHoursToDto(day, { week, exceptions })
  }
}
