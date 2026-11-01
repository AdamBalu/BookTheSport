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

/** What the overlaps leave of the losing rows: gone whole, or cut to end the day before their winner starts. */
export interface MembershipOverlaps {
  revokeIds: number[]
  trims: { id: number; validUntil: Date }[]
}

const DAY_MS = 86_400_000

/**
 * Architect's call 11 (customers design §2.9 step 5), pure: for each of the duplicate's non-revoked memberships that
 * overlaps the survivor's in the same group, the one valid longer survives (null = permanent; a tie keeps the
 * survivor's); a duplicate row overlapping several survivor rows survives only if it outlasts them all. The loser keeps
 * the days before its winner starts, since those may be paid for and nothing else covers them; with none, it is revoked.
 * What the winner covers needs no row, so every day stays at the group's price and a sold membership reads true to its
 * dates. Each side's own rows never overlap (the exclusion constraint), so after this no live row of one side overlaps a
 * live row of the other and the re-point satisfies `pricing_group_membership_no_overlap`. Ids ascending.
 */
function resolveOverlaps(
  survivor: readonly MembershipSpan[],
  duplicate: readonly MembershipSpan[],
): MembershipOverlaps {
  const revoked = new Set<number>()
  const trims = new Map<number, Date>()
  const spans = new Map(survivor.map((row) => [row.id, row]))
  const lose = (loser: MembershipSpan, winners: readonly MembershipSpan[]): MembershipSpan | null => {
    const start = Math.min(...winners.map((winner) => winner.validFrom.getTime()))
    if (loser.validFrom.getTime() >= start) {
      revoked.add(loser.id)
      return null
    }
    const validUntil = new Date(start - DAY_MS)
    trims.set(loser.id, validUntil)
    return { ...loser, validUntil }
  }
  for (const ours of duplicate) {
    const clashing = [...spans.values()].filter((theirs) => overlaps(ours, theirs))
    // The duplicate's row survives only when it outlasts every survivor row it overlaps; otherwise it alone loses, so a
    // survivor row is never cut for a duplicate row that loses as well.
    if (clashing.length === 0) continue
    if (!clashing.every((theirs) => outlasts(ours, theirs))) {
      lose(ours, clashing)
      continue
    }
    for (const theirs of clashing) {
      const left = lose(theirs, [ours])
      if (left === null) spans.delete(theirs.id)
      else spans.set(theirs.id, left)
    }
  }
  return {
    revokeIds: [...revoked].sort((a, b) => a - b),
    trims: [...trims].sort(([a], [b]) => a - b).map(([id, validUntil]) => ({ id, validUntil })),
  }
}

/** The memberships the merge moves (all of the duplicate's, revoked ones included) and what it does to the losers first. */
export async function planMembershipMerge(
  tx: TenantTx,
  input: Pick<ProfileMergeInput, 'survivorId' | 'duplicateId'>,
): Promise<{ moved: number } & MembershipOverlaps> {
  const live = (customerProfileId: string) =>
    tx.customerGroupMembership.findMany({
      where: { customerProfileId, revokedAt: null, deletedAt: null },
      select: SPAN_SELECT,
      orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
    })
  const survivor = await live(input.survivorId)
  const duplicate = await live(input.duplicateId)
  const moved = await tx.customerGroupMembership.count({ where: { customerProfileId: input.duplicateId } })
  return { moved, ...resolveOverlaps(survivor, duplicate) }
}

/** Revokes or cuts the overlap losers, then re-points every membership of the duplicate; returns how many moved. */
export async function mergeMemberships(
  tx: TenantTx,
  input: ProfileMergeInput,
  { revokeIds, trims }: MembershipOverlaps,
): Promise<number> {
  const updatedBy = input.actorAccountId
  for (const { id, validUntil } of trims)
    await tx.customerGroupMembership.update({
      where: { id },
      data: { validUntil, updatedBy },
      select: { id: true },
    })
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
