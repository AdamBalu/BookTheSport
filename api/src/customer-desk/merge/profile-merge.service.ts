import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { PersonRelation, Prisma } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { CustomerBookingsReader } from '../../booking/customer-summary/customer-bookings.reader'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { LIVE_PROFILE } from '../../customer/live-profile'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { SIDE_PROFILE_SELECT } from '../card/customer-card.mapper'
import { mergeMemberships, planMembershipMerge } from './membership-merge'
import { MergePreviewDto, MergeResultDto } from './merge.dto'
import { MergeFillEnum, MergeRefusalEnum } from './merge.enum'
import { MergeMapper, MergePair } from './merge.mapper'
import { PROFILE_MERGE_STEPS, ProfileMergeInput, ProfileMergeStep, TenantTx } from './profile-merge.port'

/** A merge party as the checks, the fills and the preview read it. */
const PARTY_SELECT = {
  ...SIDE_PROFILE_SELECT,
  mergedIntoId: true,
  phoneRaw: true,
  blockedAt: true,
  blockReason: true,
  blockedByStaffId: true,
  anonymisedAt: true,
  importedLastVisitAt: true,
} satisfies Prisma.CustomerProfileSelect

type Party = Prisma.CustomerProfileGetPayload<{ select: typeof PARTY_SELECT }>

const conflict = (code: ErrorCodeEnum, message: string, details?: string[]) =>
  new AppException(HttpStatus.CONFLICT, code, message, details)

/** The duplicate's imported last visit is the later one: greatest(survivor, duplicate) takes it. */
const laterVisit = (survivor: Party, duplicate: Party): boolean =>
  duplicate.importedLastVisitAt !== null &&
  (survivor.importedLastVisitAt === null || duplicate.importedLastVisitAt > survivor.importedLastVisitAt)

/** Adds each step's counts into `into` (two steps may report the same name). */
const addCounts = (into: Record<string, number>, counts: Record<string, number>): void => {
  for (const [name, count] of Object.entries(counts)) into[name] = (into[name] ?? 0) + count
}

/**
 * CUS-4 (customers design §2.9, §6.1, §8.4; ADR-0008, ADR draft B): merges a duplicate profile into a survivor in one
 * transaction. Ownership moves (memberships, notes, then every registered `ProfileMergeStep`: bookings, participants,
 * orders, watches, pending e-mails); append-only evidence (consents, documents, personal-data views, audit entries) and
 * the duplicate's self person stay on the duplicate, reached through `mergedIntoId`. An account profile is never the one
 * merged away. Both profiles are locked exclusively first (sorted, so crossed merges never deadlock); every desk write
 * and the ADR-0008 claim take the shared lock, so they land before the merge (and are moved) or answer
 * `CUSTOMER_MERGED`.
 */
@Injectable()
export class ProfileMergeService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    @Inject(PROFILE_MERGE_STEPS) private readonly steps: readonly ProfileMergeStep[],
    private readonly lock: CustomerProfileLock,
    private readonly bookings: CustomerBookingsReader,
    private readonly audit: AuditService,
    private readonly actors: ActorContextStore,
    private readonly mapper: MergeMapper,
  ) {}

  /** `GET …/merge-preview`: the merge's checks without the lock, then every count the merge would report. */
  @Transactional()
  async preview(survivorParam: string, duplicateParam: string): Promise<MergePreviewDto> {
    const tx = this.txHost.tx
    const [survivorId, duplicateId] = canonical(survivorParam, duplicateParam)
    const pair = await this.readPair(tx, survivorId, duplicateId)
    const refusal = refusalOf(pair)
    const input = await this.inputOf(tx, pair, new Date())
    const memberships = await planMembershipMerge(tx, input)
    const moves: Record<string, number> = {
      memberships: memberships.moved,
      notes: await tx.customerNote.count({ where: { customerProfileId: duplicateId } }),
    }
    for (const step of this.steps) addCounts(moves, await step.preview(tx, input))
    const bookingCounts = await this.bookings.historyCounts(tx, [survivorId, duplicateId])
    return this.mapper.mapMergePreviewToDto(pair, {
      refusal,
      moves,
      revokedMemberships: memberships.revokeIds.length,
      fills: fillsOf(pair),
      carriesBlock: carriesBlock(pair),
      bookingCounts,
    })
  }

  /** `POST …/merge`: §2.9 steps 1–7 in that order; returns the counts of what moved. */
  @Transactional()
  async merge(survivorParam: string, duplicateParam: string): Promise<MergeResultDto> {
    const tx = this.txHost.tx
    const [survivorId, duplicateId] = canonical(survivorParam, duplicateParam)
    await this.lock.exclusive(tx, [survivorId, duplicateId])
    const pair = await this.readPair(tx, survivorId, duplicateId)
    const refusal = refusalOf(pair)
    if (refusal === MergeRefusalEnum.BOTH_SIGNED_IN)
      throw conflict(ErrorCodeEnum.MERGE_BOTH_SIGNED_IN, 'Two customers with their own accounts cannot be merged.')
    if (refusal === MergeRefusalEnum.ACCOUNT_ON_DUPLICATE) throw accountOnDuplicate()
    const input = await this.inputOf(tx, pair, new Date())
    const updatedBy = input.actorAccountId
    const memberships = await planMembershipMerge(tx, input)
    const fills = fillsOf(pair)
    const blockCarried = carriesBlock(pair)

    // 3. The duplicate first: the e-mail partial unique and the imported-history trigger both need it merged. Only a
    // live desk profile: under the exclusive lock nothing can claim it, the condition is the backstop.
    const merged = await tx.customerProfile.updateMany({
      where: { id: duplicateId, ...LIVE_PROFILE, userAccountId: null },
      data: { mergedIntoId: survivorId, mergedAt: input.now, updatedBy },
    })
    if (merged.count !== 1) throw accountOnDuplicate()
    await tx.customerProfile.updateMany({
      where: { mergedIntoId: duplicateId },
      data: { mergedIntoId: survivorId, updatedBy },
    })

    // 4. The survivor keeps its own settings; it only takes the contacts it lacks, a block it does not have, and the later
    // of the two last visits the import brought (review of a4d6416a M2).
    const { survivor, duplicate } = pair
    const survivorData: Prisma.CustomerProfileUncheckedUpdateInput = {
      ...(laterVisit(survivor, duplicate) ? { importedLastVisitAt: duplicate.importedLastVisitAt } : {}),
      ...(fills.includes(MergeFillEnum.PHONE) ? { phoneE164: duplicate.phoneE164, phoneRaw: duplicate.phoneRaw } : {}),
      ...(fills.includes(MergeFillEnum.EMAIL) ? { emailNormalized: duplicate.emailNormalized } : {}),
      ...(blockCarried
        ? {
            blockedAt: duplicate.blockedAt,
            blockReason: duplicate.blockReason,
            blockedByStaffId: duplicate.blockedByStaffId,
          }
        : {}),
    }
    if (Object.keys(survivorData).length > 0)
      await tx.customerProfile.update({ where: { id: survivor.id }, data: { ...survivorData, updatedBy } })

    // 5. The core moves.
    const moved: Record<string, number> = { memberships: await mergeMemberships(tx, input, memberships) }
    moved.notes = (
      await tx.customerNote.updateMany({
        where: { customerProfileId: duplicateId, deletedAt: null },
        data: { customerProfileId: survivorId, updatedBy },
      })
    ).count
    await tx.customerDuplicateDismissal.deleteMany({
      where: { OR: [{ profileAId: duplicateId }, { profileBId: duplicateId }] },
    })

    // 6. Every registered step, in its fixed order.
    for (const step of this.steps) addCounts(moved, await step.merge(tx, input))

    // 7. One entry on each side: ids, counts, field names and booleans only (ADR draft E).
    await this.audit.record(tx, {
      entityType: 'CustomerProfile',
      entityId: survivorId,
      oldValues: {},
      newValues: {
        mergedProfileId: duplicateId,
        moved,
        revokedMembershipIds: memberships.revokeIds,
        cutMembershipIds: memberships.trims.map(({ id }) => id),
        filledFields: fills,
        blockCarried,
      },
    })
    await this.audit.record(tx, {
      entityType: 'CustomerProfile',
      entityId: duplicateId,
      oldValues: { mergedIntoId: null },
      newValues: { mergedIntoId: survivorId },
    })
    return { survivorId, moved }
  }

  /** Both live at this centre (404 / 409 `CUSTOMER_MERGED`), then not the same profile (400). */
  private async readPair(tx: TenantTx, survivorId: string, duplicateId: string): Promise<MergePair<Party>> {
    const survivor = await readLive(tx, survivorId)
    const duplicate = await readLive(tx, duplicateId)
    if (survivorId === duplicateId)
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.MERGE_SAME_PROFILE,
        'A customer cannot be merged into itself.',
      )
    return { survivor, duplicate }
  }

  private async inputOf(tx: TenantTx, pair: MergePair<Party>, now: Date): Promise<ProfileMergeInput> {
    const staff = this.actors.get().staff
    if (!staff) throw new Error('A merge needs a staff actor (Access.staff).')
    return {
      survivorId: pair.survivor.id,
      duplicateId: pair.duplicate.id,
      survivorPersonId: await selfPersonId(tx, pair.survivor.id),
      duplicatePersonId: await selfPersonId(tx, pair.duplicate.id),
      now,
      actorAccountId: staff.userAccountId,
    }
  }
}

/**
 * Ids as PostgreSQL prints them (lower case): the advisory lock keys hash the id text, so an upper-case id in a URL must
 * lock the same key a desk write takes, and the same-profile check must see one profile.
 */
const canonical = (survivorId: string, duplicateId: string): [string, string] => [
  survivorId.toLowerCase(),
  duplicateId.toLowerCase(),
]

async function readLive(tx: TenantTx, id: string): Promise<Party> {
  const profile = await tx.customerProfile.findUniqueOrThrow({ where: { id }, select: PARTY_SELECT })
  if (profile.mergedIntoId !== null)
    throw conflict(ErrorCodeEnum.CUSTOMER_MERGED, 'This customer was merged into another profile.', [
      profile.mergedIntoId,
    ])
  if (profile.anonymisedAt !== null) throw conflict(ErrorCodeEnum.CUSTOMER_ANONYMISED, 'This customer was anonymised.')
  return profile
}

async function selfPersonId(tx: TenantTx, profileId: string): Promise<string> {
  const person = await tx.person.findFirstOrThrow({
    where: { customerProfileId: profileId, relation: PersonRelation.self },
    select: { id: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return person.id
}

const accountOnDuplicate = () =>
  conflict(
    ErrorCodeEnum.MERGE_ACCOUNT_ON_DUPLICATE,
    'A customer with an account cannot be merged into one without; merge the other way round.',
  )

/** Architect's call 8: an account profile is never merged away; two accounts are never merged. */
function refusalOf({ survivor, duplicate }: MergePair<Party>): MergeRefusalEnum | null {
  if (duplicate.userAccountId === null) return null
  return survivor.userAccountId === null ? MergeRefusalEnum.ACCOUNT_ON_DUPLICATE : MergeRefusalEnum.BOTH_SIGNED_IN
}

/** Architect's call 10: the survivor's empty phone and e-mail are filled from the duplicate. */
function fillsOf({ survivor, duplicate }: MergePair<Party>): MergeFillEnum[] {
  const fills: MergeFillEnum[] = []
  if (survivor.phoneE164 === null && duplicate.phoneE164 !== null) fills.push(MergeFillEnum.PHONE)
  if (survivor.emailNormalized === null && duplicate.emailNormalized !== null) fills.push(MergeFillEnum.EMAIL)
  return fills
}

/** A merge never drops a block: the duplicate's moves to a survivor that is not blocked. */
const carriesBlock = ({ survivor, duplicate }: MergePair<Party>): boolean =>
  duplicate.blockedAt !== null && survivor.blockedAt === null
