import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { CentreKind, CentreStatus } from '../../../generated/prisma'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { AppConfigService } from '../../config/app-config.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'

/** A tenant, platform or import transaction: the two platform-level tables read here have no row level security. */
type TrialTx = Pick<TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx'], 'centre' | 'userAccount'>

/** What the exemption reads of the resolved centre (cached by the resolver, so no query for a real centre). */
interface TrialCentreFacts {
  id: string
  kind: CentreKind
  status: CentreStatus
  trialExpiresAt: Date | null
}

/** What the token says of the signed-in identity: a trial account's e-mail and username are its trial username. */
interface TrialIdentity {
  email: string
  username: string
}

/** The realm role Keycloak asks OTP for (ADR-0017): a token holding it never gets the trial exemption. */
const STAFF_REALM_ROLE = 'staff'

const trialRestricted = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.TRIAL_RESTRICTED, 'A trial centre cannot do this.')

/**
 * Trial design §3.2, §7: what the rest of the api asks about self-service trials, and the only file of
 * `src/platform/trials/` besides the module that it may import (dependency-cruiser `trials-public-surface`). It injects
 * only the config: every read runs in the caller's transaction, so `AccessGuard` asks inside its one `TenantDb.run`.
 */
@Injectable()
export class TrialAccessPort {
  constructor(private readonly config: AppConfigService) {}

  /**
   * S2: a trial admin signs in without OTP. True only for a live trial (kind `trial`, `active`, not expired), a token
   * without the `staff` realm role, and the account this trial was made for. A real centre answers false with no query.
   */
  async isExemptTrialAdmin(
    tx: TrialTx,
    centre: TrialCentreFacts,
    subject: string,
    roles: readonly string[],
    now: Date,
  ): Promise<boolean> {
    if (roles.includes(STAFF_REALM_ROLE) || !this.isLiveTrial(centre, now)) return false
    const accounts = await tx.userAccount.count({ where: { keycloakSubject: subject, trialCentreId: centre.id } })
    return accounts > 0
  }

  /** A trial centre, in whatever status. */
  isTrial(centre: { kind: CentreKind }): boolean {
    return centre.kind === CentreKind.trial
  }

  /** 409 TRIAL_RESTRICTED: invitations, going live, a custom domain, import and snapshots are not for trials. */
  assertNotTrial(centre: { kind: CentreKind }): void {
    if (this.isTrial(centre)) throw trialRestricted()
  }

  async isTrialCentre(tx: TrialTx, centreId: string): Promise<boolean> {
    const centre = await tx.centre.findUnique({ where: { id: centreId }, select: { kind: true } })
    return centre !== null && this.isTrial(centre)
  }

  async assertNotTrialCentre(tx: TrialTx, centreId: string): Promise<void> {
    if (await this.isTrialCentre(tx, centreId)) throw trialRestricted()
  }

  /** The trial an account was made for, or null for every other account (S3). */
  async trialCentreOf(tx: TrialTx, keycloakSubject: string): Promise<string | null> {
    const account = await tx.userAccount.findUnique({ where: { keycloakSubject }, select: { trialCentreId: true } })
    return account?.trialCentreId ?? null
  }

  /** 409 TRIAL_RESTRICTED for a trial account, confined yet or not: it never becomes staff anywhere (S2). */
  async assertNotTrialAccount(tx: TrialTx, keycloakSubject: string, email: string): Promise<void> {
    if (this.isTrialIdentity({ email, username: email })) throw trialRestricted()
    if ((await this.trialCentreOf(tx, keycloakSubject)) !== null) throw trialRestricted()
  }

  /**
   * S3: a trial account acts as a customer in its own trial only; 403 TRIAL_ACCOUNT_ELSEWHERE anywhere else. An identity
   * on `TRIAL_ACCOUNT_EMAIL_DOMAIN` is a trial account even before provisioning confined its mirror (`trialCentreId`
   * null): it is refused everywhere until then. Belt and braces: Keycloak keeps that account disabled until then too.
   * The signup table is never read here: the tenant role has no access to it (XC-20).
   */
  assertMayActAt(trialCentreId: string | null, identity: TrialIdentity, centreId: string): void {
    if (trialCentreId === null ? !this.isTrialIdentity(identity) : trialCentreId === centreId) return
    throw new AppException(
      HttpStatus.FORBIDDEN,
      ErrorCodeEnum.TRIAL_ACCOUNT_ELSEWHERE,
      'This trial account can only be used in its own trial centre.',
    )
  }

  /** Every trial account is `<slug token>@TRIAL_ACCOUNT_EMAIL_DOMAIN`, as e-mail and username alike (trial design §3.1). */
  private isTrialIdentity({ email, username }: TrialIdentity): boolean {
    const suffix = `@${this.config.trials.accountEmailDomain.toLowerCase()}`
    return [email, username].some((name) => name.trim().toLowerCase().endsWith(suffix))
  }

  private isLiveTrial(centre: TrialCentreFacts, now: Date): boolean {
    return (
      this.isTrial(centre) &&
      centre.status === CentreStatus.active &&
      centre.trialExpiresAt !== null &&
      centre.trialExpiresAt > now
    )
  }
}
