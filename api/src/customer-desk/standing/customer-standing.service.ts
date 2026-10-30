import { Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { CustomerBookingsReader } from '../../booking/customer-summary/customer-bookings.reader'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CustomerBlockDto, CustomerLimitDto } from '../card/customer-card.dto'
import { BLOCK_SELECT, CustomerCardMapper } from '../card/customer-card.mapper'
import { deskStaff } from '../desk-actor'
import { BlockCustomerReqDto, PayLaterDto, PayLaterReqDto } from './customer-standing.dto'
import { CustomerStandingMapper } from './customer-standing.mapper'

/**
 * What the desk decides about a customer's online standing (customers design §2.5, §2.6): the staff block (CUS-7,
 * reception and up), the BKG-7 lift (reception and up) and trusted pay later (BKG-5, the centre admin). Audited
 * without the block reason (ADR draft E); a request that changes nothing writes no entry.
 */
@Injectable()
export class CustomerStandingService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly lock: CustomerProfileLock,
    private readonly bookings: CustomerBookingsReader,
    private readonly audit: AuditService,
    private readonly actors: ActorContextStore,
    private readonly cards: CustomerCardMapper,
    private readonly mapper: CustomerStandingMapper,
  ) {}

  /** Blocks, or re-blocks with a new reason: all three columns are set (since, reason, by). */
  @Transactional()
  async block(customerId: string, body: BlockCustomerReqDto): Promise<CustomerBlockDto> {
    const tx = this.txHost.tx
    const before = await this.lock.share(tx, customerId)
    const staff = deskStaff(this.actors)
    const after = await tx.customerProfile.update({
      where: { id: customerId },
      data: {
        blockedAt: new Date(),
        blockReason: body.reason,
        blockedByStaffId: staff.staffMemberId,
        updatedBy: staff.userAccountId,
      },
      select: BLOCK_SELECT,
    })
    // A first block is the state change; a re-block records when it was renewed. Never the reason text.
    const values =
      before.blockedAt === null
        ? { oldValues: { blocked: false }, newValues: { blocked: true } }
        : { oldValues: { blockedAt: before.blockedAt }, newValues: { blockedAt: after.blockedAt } }
    await this.audit.record(tx, { entityType: 'CustomerProfile', entityId: customerId, ...values })
    const block = this.cards.mapCustomerBlockToDto(after)
    if (block === null) throw new Error(`Customer profile ${customerId} has no block after blocking it.`)
    return block
  }

  /** Idempotent: an unblocked customer stays as they are, without an entry. */
  @Transactional()
  async unblock(customerId: string): Promise<void> {
    const tx = this.txHost.tx
    const profile = await this.lock.share(tx, customerId)
    if (profile.blockedAt === null) return
    const { userAccountId: updatedBy } = deskStaff(this.actors)
    await tx.customerProfile.update({
      where: { id: customerId },
      data: { blockedAt: null, blockReason: null, blockedByStaffId: null, updatedBy },
    })
    await this.audit.record(tx, {
      entityType: 'CustomerProfile',
      entityId: customerId,
      oldValues: { blocked: true },
      newValues: { blocked: false },
    })
  }

  /** BKG-7: strikes before now stop counting (customer-booking §2.7). */
  @Transactional()
  async liftBookingLimit(customerId: string): Promise<CustomerLimitDto> {
    const tx = this.txHost.tx
    const before = await this.lock.share(tx, customerId)
    const now = new Date()
    await tx.customerProfile.update({
      where: { id: customerId },
      data: { bookingLimitLiftedAt: now, updatedBy: deskStaff(this.actors).userAccountId },
    })
    await this.audit.record(tx, {
      entityType: 'CustomerProfile',
      entityId: customerId,
      oldValues: { bookingLimitLiftedAt: before.bookingLimitLiftedAt },
      newValues: { bookingLimitLiftedAt: now },
    })
    return this.mapper.mapCustomerLimitToDto(await this.bookings.limitOf(tx, customerId, now))
  }

  /** BKG-5, the centre admin's choice; the same value again is a no-op. */
  @Transactional()
  async setPayLater(customerId: string, body: PayLaterReqDto): Promise<PayLaterDto> {
    const tx = this.txHost.tx
    const profile = await this.lock.share(tx, customerId)
    if (profile.trustedPayLater === body.trusted) return this.mapper.mapPayLaterToDto(profile)
    const saved = await tx.customerProfile.update({
      where: { id: customerId },
      data: { trustedPayLater: body.trusted, updatedBy: deskStaff(this.actors).userAccountId },
      select: { trustedPayLater: true },
    })
    await this.audit.record(tx, {
      entityType: 'CustomerProfile',
      entityId: customerId,
      oldValues: { trustedPayLater: profile.trustedPayLater },
      newValues: { trustedPayLater: saved.trustedPayLater },
    })
    return this.mapper.mapPayLaterToDto(saved)
  }
}
