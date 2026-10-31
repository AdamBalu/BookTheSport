import { ActorKind, LedgerTransactionKind } from '../../../generated/prisma'
import { ProfileMergeInput, ProfileMergeStep, TenantTx } from '../../customer-desk/merge/profile-merge.port'
import { creditBalance } from './balances'
import { creditMoveEntries, postLedger } from './posting'

/**
 * The ledger step of a customer merge (payments design §7.5, ADR-0060): the duplicate's positive credit moves to the
 * survivor in a `profile_merge` transaction. The append-only rows stay on the duplicate, and orders follow the booking
 * step. It injects nothing (depcruise `merge-steps-inject-nothing`): `profile-merge.module.ts` instantiates it.
 */
export class LedgerProfileMerge implements ProfileMergeStep {
  readonly name = 'ledger'

  async preview(tx: TenantTx, input: ProfileMergeInput): Promise<Record<string, number>> {
    return { creditMinor: await creditBalance(tx, input.duplicateId) }
  }

  async merge(tx: TenantTx, input: ProfileMergeInput): Promise<Record<string, number>> {
    const creditMinor = await creditBalance(tx, input.duplicateId)
    if (creditMinor > 0) {
      const staff = await tx.staffMember.findFirst({
        where: { userAccountId: input.actorAccountId },
        select: { id: true },
      })
      await postLedger(tx, {
        kind: LedgerTransactionKind.profile_merge,
        actor: { kind: ActorKind.staff, staffId: staff?.id ?? null },
        occurredAt: input.now,
        entries: creditMoveEntries(input.duplicateId, input.survivorId, creditMinor),
      })
    }
    return { creditMinor }
  }
}
