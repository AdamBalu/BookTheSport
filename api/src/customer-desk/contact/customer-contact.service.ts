import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { PersonRelation } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { uniqueViolationFields } from '../../common/exceptions/unique-violation'
import { LIVE_PROFILE } from '../../customer/live-profile'
import { normalizePhone, phoneRegionFor } from '../../customer/phone'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { normalizeEmail } from '../../identity/user-account.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { deskStaff } from '../desk-actor'
import { CustomerContactDto, UpdateCustomerContactDto } from './customer-contact.dto'
import { CustomerContactMapper } from './customer-contact.mapper'

/** The contact fields an edit may change, as the audit names them (never their values, ADR draft E). */
type ContactField = 'firstName' | 'lastName' | 'phone' | 'email'

const emailTaken = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.EMAIL_TAKEN, 'A customer with this e-mail already exists here.')

/**
 * Contact edit at the desk (customers design §2.7, architect's call 17): a desk profile's name, phone and e-mail; an
 * account profile's phone only (the customer owns the rest through the account). Giving a desk profile an e-mail makes
 * it claimable by a sign-up with that verified e-mail (ADR-0008).
 */
@Injectable()
export class CustomerContactService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly lock: CustomerProfileLock,
    private readonly audit: AuditService,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly mapper: CustomerContactMapper,
  ) {}

  /** Writes only what changed and audits the changed field names; nothing changed → no write, no entry. */
  @Transactional()
  async update(customerId: string, body: UpdateCustomerContactDto): Promise<CustomerContactDto> {
    const tx = this.txHost.tx
    if (Object.values(body).every((value) => value === undefined))
      throw new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.VALIDATION_FAILED, 'Change at least one field.')
    const profile = await this.lock.share(tx, customerId)
    const accountOwned = [body.firstName, body.lastName, body.email].some((value) => value !== undefined)
    if (profile.userAccountId !== null && accountOwned)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CUSTOMER_FIELD_OWNED_BY_ACCOUNT,
        'The customer changes their name and e-mail in their own account.',
      )
    const self = await tx.person.findFirstOrThrow({
      where: { customerProfileId: customerId, relation: PersonRelation.self },
      orderBy: { createdAt: 'asc' },
    })
    const next = {
      firstName: body.firstName ?? self.firstName,
      lastName: body.lastName ?? self.lastName,
      phoneE164: body.phone === undefined ? profile.phoneE164 : this.phoneOf(body.phone),
      emailNormalized:
        body.email === undefined ? profile.emailNormalized : body.email === null ? null : normalizeEmail(body.email),
    }
    const changes: Record<ContactField, boolean> = {
      firstName: next.firstName !== self.firstName,
      lastName: next.lastName !== self.lastName,
      phone: next.phoneE164 !== profile.phoneE164,
      email: next.emailNormalized !== profile.emailNormalized,
    }
    const changedFields = (Object.keys(changes) as ContactField[]).filter((field) => changes[field])
    const result = { id: customerId, ...next }
    if (changedFields.length === 0) return this.mapper.mapCustomerContactToDto(result)
    const { userAccountId: updatedBy } = deskStaff(this.actors)
    if (changes.email && next.emailNormalized !== null) await this.assertEmailFree(customerId, next.emailNormalized)
    if (changes.firstName || changes.lastName)
      await tx.person.update({
        where: { id: self.id },
        data: { firstName: next.firstName, lastName: next.lastName, updatedBy },
      })
    if (changes.phone || changes.email) {
      try {
        await tx.customerProfile.update({
          where: { id: customerId },
          data: {
            phoneE164: next.phoneE164,
            phoneRaw: body.phone === undefined ? profile.phoneRaw : body.phone,
            emailNormalized: next.emailNormalized,
            updatedBy,
          },
        })
      } catch (err: unknown) {
        // A profile write can only break the live e-mail unique (a concurrent edit or sign-up took it), ADR-0042.
        if (uniqueViolationFields(err) !== null) throw emailTaken()
        throw err
      }
    }
    await this.audit.record(tx, {
      entityType: 'CustomerProfile',
      entityId: customerId,
      oldValues: {},
      newValues: { changedFields },
    })
    return this.mapper.mapCustomerContactToDto(result)
  }

  private phoneOf(phone: string | null): string | null {
    if (phone === null) return null
    const centre = this.centres.get()
    if (!centre) throw new Error('A contact edit needs a resolved centre (CentreScope required).')
    return normalizePhone(phone, phoneRegionFor(centre))
  }

  /** E-mail is unique among live profiles (the partial unique `customer_profile_email_live`). */
  private async assertEmailFree(customerId: string, emailNormalized: string): Promise<void> {
    const holder = await this.txHost.tx.customerProfile.findFirst({
      where: { emailNormalized, id: { not: customerId }, ...LIVE_PROFILE },
      select: { id: true },
    })
    if (holder) throw emailTaken()
  }
}
