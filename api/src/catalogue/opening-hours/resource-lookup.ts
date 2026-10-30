import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Resource } from '../../../generated/prisma'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { HoursScope } from './hours-scope'

export const invalidHours = (message: string) =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.OPENING_HOURS_INVALID, message)

export const invalidWindow = (message: string) =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.INVALID_TIME_WINDOW, message)

/** The longest exception or closure: a year, leap day included (design §2.5, §2.6). */
export const MAX_SPAN_DAYS = 366

/**
 * The resource a schedule, exception or closure names, read under RLS: an unknown or another centre's id answers the
 * plain P2025 404 (XC-3), archived resources included (they stay readable, design §2.7).
 */
@Injectable()
export class ResourceLookup {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: HoursScope,
  ) {}

  get(resourceId: string): Promise<Resource> {
    return this.txHost.tx.resource.findUniqueOrThrow({
      where: { centreId_id: { centreId: this.scope.centre().id, id: resourceId }, deletedAt: null },
    })
  }
}
