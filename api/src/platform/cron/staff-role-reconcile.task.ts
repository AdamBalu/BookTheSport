import { Injectable, NotFoundException } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'
import { AppConfigService } from '../../config/app-config.service'
import { CustomLogger } from '../../logging/logger.service'
import { StaffRoleOutcomeEnum, StaffService } from '../../staff/staff.service'
import { PlatformDb, PlatformTx } from '../db/platform-db.service'

const MS_PER_HOUR = 3_600_000
/**
 * An invitation in flight: `StaffService.invite` grants `staff`, writes the membership, then sends the e-mail and only
 * then sets `invitationSentAt`. A membership written this recently is never revoked, but it does not earn a grant.
 */
const IN_FLIGHT_GRACE_MS = 15 * 60_000

/**
 * ADR-0035 draft (design §10 T6): the realm role `staff` follows the memberships, both ways. An account is granted
 * `staff` while it has an active membership (not deactivated, not deleted) that is activated (signed in with 2FA) or
 * whose invitation is within the invitation lifespan. Otherwise it is revoked (never from a platform admin), unless
 * an active membership was written in the last 15 minutes (an invitation in flight), which is left as it is. The grant heals a revoke that raced an invitation or a reactivation. Run by
 * `src/cron/staff-role-reconcile.ts`.
 *
 * The accounts come from the memberships, not from Keycloak's role members: `GET /roles/staff/users` needs the
 * realm-management role `view-realm`, which fine-grained admin permissions cannot scope (T6 probe). `staff` is only
 * ever granted by an invitation, which writes a membership.
 */
@Injectable()
export class StaffRoleReconcileTask {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly staff: StaffService,
    private readonly config: AppConfigService,
    private readonly logger: CustomLogger,
  ) {}

  async run(): Promise<void> {
    const accounts = await this.platformDb.run((tx) =>
      tx.userAccount.findMany({
        // An account in erasure has no user to reconcile: Keycloak would answer for a deleted user on every run. A trial
        // account never holds `staff` (trial design §3.2): granting it would lock its admin out behind an OTP setup.
        where: { staffMemberships: { some: {} }, erasureRequestedAt: null, trialCentreId: null },
        select: { keycloakSubject: true },
        orderBy: { keycloakSubject: 'asc' },
      }),
    )
    const counts = new Map<StaffRoleOutcomeEnum, number>()
    let failed = 0
    for (const { keycloakSubject } of accounts) {
      try {
        const outcome = await this.reconcile(keycloakSubject)
        counts.set(outcome, (counts.get(outcome) ?? 0) + 1)
      } catch (err: unknown) {
        failed += 1
        this.logger.warn({
          message: 'Staff role not reconciled',
          code: 'STAFF_ROLE_RECONCILE_FAILED',
          keycloakSubject,
          reason: err instanceof Error ? err.message : String(err),
        })
      }
    }
    this.logger.log({
      message: 'Staff roles reconciled',
      code: 'STAFF_ROLE_RECONCILED',
      accounts: accounts.length,
      failed,
      ...Object.fromEntries(counts),
    })
    // A non-zero exit: the scheduler shows the run as failed, and the next run tries those accounts again.
    if (failed > 0) throw new Error(`${String(failed)} staff role(s) could not be reconciled.`)
  }

  /** Decided per account right before its Keycloak call, so a change since the list was read is honoured. */
  private async reconcile(keycloakSubject: string): Promise<StaffRoleOutcomeEnum> {
    const { qualifies, inFlight } = await this.platformDb.run(async (tx) => ({
      qualifies: await this.countMemberships(tx, keycloakSubject, false),
      inFlight: await this.countMemberships(tx, keycloakSubject, true),
    }))
    if (qualifies === 0 && inFlight > 0) return StaffRoleOutcomeEnum.IN_FLIGHT
    try {
      const outcome =
        qualifies > 0
          ? await this.staff.ensureStaffRole(keycloakSubject)
          : await this.staff.revokeStaffRole(keycloakSubject)
      if (outcome === StaffRoleOutcomeEnum.REVOKED || outcome === StaffRoleOutcomeEnum.GRANTED) {
        this.logger.log({ message: `Staff role ${outcome}`, code: 'STAFF_ROLE_CHANGED', outcome, keycloakSubject })
      }
      return outcome
    } catch (err: unknown) {
      // Deleted in Keycloak: there is no role to grant or revoke.
      if (err instanceof NotFoundException) return StaffRoleOutcomeEnum.NOT_FOUND
      throw err
    }
  }

  /**
   * Active memberships of the account that qualify for a grant (activated, or invited within the lifespan), or with
   * `inFlight`, that were written in the last 15 minutes (they only hold off a revoke).
   */
  private countMemberships(tx: PlatformTx, keycloakSubject: string, inFlight: boolean): Promise<number> {
    const now = Date.now()
    const active: Prisma.StaffMemberWhereInput = {
      userAccount: { keycloakSubject },
      deactivatedAt: null,
      deletedAt: null,
    }
    const where: Prisma.StaffMemberWhereInput = inFlight
      ? { ...active, updatedAt: { gt: new Date(now - IN_FLIGHT_GRACE_MS) } }
      : {
          ...active,
          OR: [
            { activatedAt: { not: null } },
            {
              invitationSentAt: {
                gt: new Date(now - this.config.keycloakAdmin.invitationLifespanHours * MS_PER_HOUR),
              },
            },
          ],
        }
    return tx.staffMember.count({ where })
  }
}
