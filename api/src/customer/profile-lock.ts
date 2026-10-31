import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { CustomerProfile } from '../../generated/prisma'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../prisma/prisma.client'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** A profile that is not merged, read after its shared lock was granted. */
export type LiveProfile = CustomerProfile & { mergedIntoId: null }

interface ShareOptions {
  /** Only check-in: a benefit booking must stay resolvable after its booker was anonymised (customer-data-gdpr §2.2). */
  allowAnonymised?: boolean
}

/** A uuid's text in one case: `ParseUUIDPipe` accepts upper case, and an upper-case id must lock the same key. */
const lockKey = (profileId: string) => `customer:${profileId.toLowerCase()}`
/** The distinct ids in the one order every caller locks them in (lower case, sorted), so no two callers cross. */
const lockOrder = (profileIds: readonly string[]) => [...new Set(profileIds.map((id) => id.toLowerCase()))].sort()

/**
 * The profile lock protocol (customers design §6.1, ADR draft B): a merge takes `exclusive` on both profiles; every desk
 * write that attaches a row to a profile takes `share` before its first read. A desk write racing a merge therefore
 * lands before it (and is moved) or waits and answers `CUSTOMER_MERGED`. Transaction-scoped advisory locks only.
 *
 * One `share` call per transaction, or one `shareMany` for several profiles: two separate `share` calls in opposite
 * orders can deadlock behind a queued `exclusive` (a waiting exclusive lock blocks later shared requests).
 */
@Injectable()
export class CustomerProfileLock {
  /** Exclusive locks on every profile, in sorted order, so two crossed merges never deadlock. */
  async exclusive(tx: TenantTx, profileIds: readonly string[]): Promise<void> {
    for (const id of lockOrder(profileIds)) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey(id)}, 0))`
    }
  }

  /**
   * The shared lock, then the profile as it is now: gone or foreign → 404 (P2025 through the global filter); merged →
   * 409 `CUSTOMER_MERGED` with the survivor's id; anonymised → 409 `CUSTOMER_ANONYMISED`.
   */
  async share(tx: TenantTx, profileId: string, options: ShareOptions = {}): Promise<LiveProfile> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${lockKey(profileId)}, 0))`
    return this.readLive(tx, profileId, options)
  }

  /**
   * The shared locks on several profiles, deduplicated and in sorted order (the order `exclusive` takes), then each
   * profile as it is now, in that order, with `share`'s answers for a gone or merged one.
   */
  async shareMany(tx: TenantTx, profileIds: readonly string[]): Promise<LiveProfile[]> {
    const ids = lockOrder(profileIds)
    for (const id of ids) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${lockKey(id)}, 0))`
    }
    const profiles: LiveProfile[] = []
    for (const id of ids) profiles.push(await this.readLive(tx, id))
    return profiles
  }

  private async readLive(tx: TenantTx, profileId: string, options: ShareOptions = {}): Promise<LiveProfile> {
    const profile = await tx.customerProfile.findUniqueOrThrow({ where: { id: profileId } })
    if (profile.mergedIntoId !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CUSTOMER_MERGED,
        'This customer was merged into another profile.',
        [profile.mergedIntoId],
      )
    }
    if (profile.anonymisedAt !== null && options.allowAnonymised !== true) {
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CUSTOMER_ANONYMISED, 'This customer was anonymised.')
    }
    return { ...profile, mergedIntoId: null }
  }
}
