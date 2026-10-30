import { ProfileMergeInput, TenantTx } from './profile-merge.port'

/** A membership as the overlap resolution reads it: `validUntil` null = permanent (dates inclusive, `[]`). */
interface MembershipSpan {
  id: number
  groupId: string
  validFrom: Date
  validUntil: Date | null
}

const SPAN_SELECT = { id: true, groupId: true, validFrom: true, validUntil: true } as const

const overlaps = (a: MembershipSpan, b: MembershipSpan): boolean =>
  a.groupId === b.groupId &&
  (b.validUntil === null || a.validFrom <= b.validUntil) &&
  (a.validUntil === null || b.validFrom <= a.validUntil)

/** The duplicate's membership is valid strictly longer than the survivor's (a tie keeps the survivor's). */
const outlasts = (duplicate: MembershipSpan, survivor: MembershipSpan): boolean => {
  if (survivor.validUntil === null) return false
  return duplicate.validUntil === null || duplicate.validUntil > survivor.validUntil
}

/**
 * Architect's call 11 (customers design §2.9 step 5), pure: for each of the duplicate's non-revoked memberships that
 * overlaps the survivor's in the same group, the one valid longer survives (null = permanent; a tie keeps the
 * survivor's) and the other is revoked; a duplicate row overlapping several survivor rows survives only if it outlasts
 * them all. Each side's own rows never overlap (the exclusion constraint), so after these
 * revocations no live row of one side overlaps a live row of the other and the re-point satisfies
 * `pricing_group_membership_no_overlap`. Returns the ids to revoke, ascending.
 */
function membershipsToRevoke(survivor: readonly MembershipSpan[], duplicate: readonly MembershipSpan[]): number[] {
  const revoked = new Set<number>()
  for (const ours of duplicate) {
    const clashing = survivor.filter((theirs) => !revoked.has(theirs.id) && overlaps(ours, theirs))
    // The duplicate's row survives only when it outlasts every survivor row it overlaps; otherwise it alone goes, so a
    // survivor row is never revoked for a duplicate row that is revoked as well.
    if (clashing.every((theirs) => outlasts(ours, theirs))) for (const theirs of clashing) revoked.add(theirs.id)
    else revoked.add(ours.id)
  }
  return [...revoked].sort((a, b) => a - b)
}

/** The memberships the merge moves (all of the duplicate's, revoked ones included) and those it revokes first. */
export async function planMembershipMerge(
  tx: TenantTx,
  input: Pick<ProfileMergeInput, 'survivorId' | 'duplicateId'>,
): Promise<{ moved: number; revokeIds: number[] }> {
  const live = (customerProfileId: string) =>
    tx.customerGroupMembership.findMany({
      where: { customerProfileId, revokedAt: null, deletedAt: null },
      select: SPAN_SELECT,
      orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
    })
  const survivor = await live(input.survivorId)
  const duplicate = await live(input.duplicateId)
  const moved = await tx.customerGroupMembership.count({ where: { customerProfileId: input.duplicateId } })
  return { moved, revokeIds: membershipsToRevoke(survivor, duplicate) }
}

/** Revokes the overlap losers, then re-points every membership of the duplicate; returns how many moved. */
export async function mergeMemberships(tx: TenantTx, input: ProfileMergeInput, revokeIds: number[]): Promise<number> {
  const updatedBy = input.actorAccountId
  if (revokeIds.length > 0)
    await tx.customerGroupMembership.updateMany({
      where: { id: { in: revokeIds }, revokedAt: null },
      data: { revokedAt: input.now, updatedBy },
    })
  const { count } = await tx.customerGroupMembership.updateMany({
    where: { customerProfileId: input.duplicateId },
    data: { customerProfileId: input.survivorId, updatedBy },
  })
  return count
}
