import { Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { GroupMembershipsService } from '../../pricing/customer-groups/group-memberships.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CustomerMembershipDto } from '../card/customer-card.dto'
import { CARD_MEMBERSHIP_SELECT, CustomerCardMapper } from '../card/customer-card.mapper'
import { deskStaff, deskViewer } from '../desk-actor'
import { GrantedMembershipDto, GrantMembershipDto } from './customer-memberships.dto'
import { CustomerMembershipsMapper } from './customer-memberships.mapper'

/**
 * The desk side of group memberships (customers design §2.4, §8.3): the profile's shared lock, then pricing's
 * `GroupMembershipsService` (the one write path and its rules), then the row as the card shows it to this viewer.
 */
@Injectable()
export class CustomerMembershipsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly lock: CustomerProfileLock,
    private readonly memberships: GroupMembershipsService,
    private readonly actors: ActorContextStore,
    private readonly cards: CustomerCardMapper,
    private readonly mapper: CustomerMembershipsMapper,
  ) {}

  @Transactional()
  async grant(customerId: string, body: GrantMembershipDto): Promise<GrantedMembershipDto> {
    const tx = this.txHost.tx
    await this.lock.share(tx, customerId)
    const staff = deskStaff(this.actors)
    const { membershipId, renewed } = await this.memberships.grant(tx, {
      profileId: customerId,
      groupId: body.groupId,
      staffId: staff.staffMemberId,
      role: staff.role,
      validUntil: body.validUntil ?? null,
    })
    return this.mapper.mapGrantedMembershipToDto(await this.get(membershipId), { renewed })
  }

  /** Idempotent: a revoked membership answers as it is. */
  @Transactional()
  async revoke(customerId: string, membershipId: number): Promise<CustomerMembershipDto> {
    const tx = this.txHost.tx
    await this.lock.share(tx, customerId)
    const { role } = deskStaff(this.actors)
    await this.memberships.revoke(tx, { profileId: customerId, membershipId, role })
    return this.get(membershipId)
  }

  private async get(membershipId: number): Promise<CustomerMembershipDto> {
    const membership = await this.txHost.tx.customerGroupMembership.findUniqueOrThrow({
      where: { id: membershipId },
      select: CARD_MEMBERSHIP_SELECT,
    })
    return this.cards.mapCustomerMembershipToDto(membership, deskViewer(deskStaff(this.actors)))
  }
}
