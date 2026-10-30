import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Language } from '../../../generated/prisma'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'

/** The signed-in customer at this centre: the account (audit `updatedBy`, event actor) and the own profile. */
export interface BookingCaller {
  accountId: string
  profileId: string
  centreId: string
  language: Language
}

/**
 * Resolves the caller of a customer route under `/me/bookings` and `/booking/watches` (design §4): always the caller's
 * own profile at this centre (RLS keeps the read to it); none → 409 PROFILE_NOT_FOUND, which the web answers with
 * onboarding, as on the booking routes.
 */
@Injectable()
export class BookingCallerService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
  ) {}

  async require(): Promise<BookingCaller> {
    const tx = this.txHost.tx
    const account = await tx.userAccount.findUnique({
      where: { keycloakSubject: this.actors.get().subject },
      select: { id: true },
    })
    const profile = account
      ? await tx.customerProfile.findFirst({
          where: { userAccountId: account.id },
          select: { id: true, centreId: true, language: true },
        })
      : null
    if (!account || !profile)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.PROFILE_NOT_FOUND,
        'You have no profile at this centre yet.',
      )
    return { accountId: account.id, profileId: profile.id, centreId: profile.centreId, language: profile.language }
  }

  centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A booking route ran without a resolved centre.')
    return centre
  }
}
