import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { AuditService } from '../audit/audit.service'
import { ActorContextStore } from '../auth/authorization/actor-context.store'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { uniqueViolationFields } from '../common/exceptions/unique-violation'
import { normalizeEmail } from '../identity/user-account.service'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { CentreContextStore } from '../tenancy/centre-context.store'
import { LIVE_PROFILE } from './live-profile'
import { normalizePhone, phoneRegionFor } from './phone'
import { CreateWalkInDto, WalkInCustomerDto } from './walk-in.dto'
import { WalkInMapper } from './walk-in.mapper'

const emailTaken = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.EMAIL_TAKEN, 'A customer with this e-mail already exists here.')

/** Desk profiles without an account (AUTH-5): reception creates them, sign-up with the verified e-mail claims them. */
@Injectable()
export class WalkInService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly audit: AuditService,
    private readonly mapper: WalkInMapper,
  ) {}

  @Transactional()
  async create(body: CreateWalkInDto): Promise<WalkInCustomerDto> {
    const centre = this.centres.get()
    if (!centre) throw new Error('POST /customers/walk-in ran without a resolved centre.')
    const phoneE164 = normalizePhone(body.phone, phoneRegionFor(centre))
    const emailNormalized = body.email === undefined ? null : normalizeEmail(body.email)
    if (emailNormalized) {
      const holder = await this.txHost.tx.customerProfile.findFirst({
        where: { emailNormalized, ...LIVE_PROFILE },
        select: { id: true },
      })
      if (holder) throw emailTaken()
    }
    const { defaultLanguage } = await this.txHost.tx.centre.findUniqueOrThrow({
      where: { id: centre.id },
      select: { defaultLanguage: true },
    })
    const actor = await this.txHost.tx.userAccount.findUniqueOrThrow({
      where: { keycloakSubject: this.actors.get().subject },
      select: { id: true },
    })
    try {
      const profile = await this.txHost.tx.customerProfile.create({
        data: {
          centreId: centre.id,
          emailNormalized,
          phoneE164,
          phoneRaw: body.phone,
          language: defaultLanguage,
          updatedBy: actor.id,
        },
        select: { id: true, customerNumber: true, emailNormalized: true },
      })
      const person = await this.txHost.tx.person.create({
        data: {
          centreId: centre.id,
          customerProfileId: profile.id,
          firstName: body.firstName,
          lastName: body.lastName,
          updatedBy: actor.id,
        },
        select: { firstName: true, lastName: true },
      })
      await this.audit.record(this.txHost.tx, {
        entityType: 'CustomerProfile',
        entityId: profile.id,
        oldValues: null,
        newValues: { customerProfileId: profile.id, source: 'walk_in' },
      })
      return this.mapper.mapWalkInToDto({ ...profile, phoneE164 }, person)
    } catch (err: unknown) {
      // A concurrent request created a profile with the same e-mail first.
      if (uniqueViolationFields(err)?.includes('email_normalized')) throw emailTaken()
      throw err
    }
  }
}
