import { Injectable, NotFoundException } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'
import { AppConfigService } from '../../config/app-config.service'
import { CustomLogger } from '../../logging/logger.service'
import { StaffRoleRevocationEnum, StaffService } from '../../staff/staff.service'
import { PlatformDb, PlatformTx } from '../db/platform-db.service'

const MS_PER_HOUR = 3_600_000
/**
 * An invitation in flight: `StaffService.invite` grants `staff`, writes the membership, then sends the e-mail and only
 * then sets `invitationSentAt`. A membership written this recently is never revoked from under it.
 */
const IN_FLIGHT_GRACE_MS = 15 * 60_000

/**
 * ADR-0035 draft (design §10 T6): revokes the realm role `staff` from every account whose memberships no longer
 * justify it. An account keeps `staff` while it has an active membership (not deactivated, not deleted) that is
 * activated (signed in with 2FA), or whose invitation is within the invitation lifespan. Platform admins are never
 * touched (`StaffService.revokeStaffRole`). Run by `src/cron/staff-role-reconcile.ts`.
 *
 * The candidates come from the memberships, not from Keycloak's role members: `GET /roles/staff/users` needs the
 * realm-management role `view-realm`, which fine-grained admin permissions cannot scope (T6 probe). Only an account
 * that ever had a membership is considered; `staff` is only ever granted by an invitation, which writes one.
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
    const candidates = await this.platformDb.run((tx) => this.findCandidates(tx))
    const counts = new Map<string, number>()
    let failed = 0
    for (const { keycloakSubject } of candidates) {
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
      candidates: candidates.length,
      failed,
      ...Object.fromEntries(counts),
    })
    // A non-zero exit: the scheduler shows the run as failed, and the next run tries those accounts again.
    if (failed > 0) throw new Error(`${String(failed)} staff role(s) could not be reconciled.`)
  }

  /** Re-checked right before the revocation: an invitation sent since the candidate list was read keeps the role. */
  private async reconcile(keycloakSubject: string): Promise<string> {
    const still = await this.platformDb.run((tx) => this.findCandidates(tx, keycloakSubject))
    if (still.length === 0) return 'kept'
    try {
      const outcome = await this.staff.revokeStaffRole(keycloakSubject)
      if (outcome === StaffRoleRevocationEnum.REVOKED) {
        this.logger.log({ message: 'Staff role revoked', code: 'STAFF_ROLE_REVOKED', keycloakSubject })
      }
      return outcome
    } catch (err: unknown) {
      // Deleted in Keycloak: there is no role left to revoke.
      if (err instanceof NotFoundException) return 'not_found'
      throw err
    }
  }

  /** Accounts with a membership, none of which keeps `staff` (optionally just the one subject). */
  private findCandidates(tx: PlatformTx, keycloakSubject?: string): Promise<{ keycloakSubject: string }[]> {
    const now = Date.now()
    const keeps: Prisma.StaffMemberWhereInput = {
      deactivatedAt: null,
      deletedAt: null,
      OR: [
        { activatedAt: { not: null } },
        {
          invitationSentAt: {
            gt: new Date(now - this.config.keycloakAdmin.invitationLifespanHours * MS_PER_HOUR),
          },
        },
        { updatedAt: { gt: new Date(now - IN_FLIGHT_GRACE_MS) } },
      ],
    }
    return tx.userAccount.findMany({
      where: {
        ...(keycloakSubject === undefined ? {} : { keycloakSubject }),
        staffMemberships: { some: {} },
        NOT: { staffMemberships: { some: keeps } },
      },
      select: { keycloakSubject: true },
      orderBy: { keycloakSubject: 'asc' },
    })
  }
}
