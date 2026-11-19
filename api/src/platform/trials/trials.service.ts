import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import { isUUID } from 'class-validator'
import { randomUUID } from 'node:crypto'

import { TrialStatus } from '../../../generated/prisma'
import { KeycloakTrialAccounts } from '../../apis/keycloak-admin/keycloak-trial-accounts'
import { TurnstileOutcomeEnum } from '../../apis/turnstile/turnstile.dto'
import { TurnstileService } from '../../apis/turnstile/turnstile.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { AppConfigService } from '../../config/app-config.service'
import { CustomLogger } from '../../logging/logger.service'
import { PlatformDb, PlatformTx } from '../db/platform-db.service'
import { scrubbedError } from '../snapshots/data-job.runner'
import { TRIAL_CHALLENGE_ACTION } from './config'
import {
  clientHashOf,
  hashStatusToken,
  newSlugToken,
  newStatusToken,
  newTrialPassword,
  statusTokenMatches,
} from './trial-credentials'
import { TrialProvisioningRunner } from './trial-provisioning.runner'
import { CreateTrialDto, TrialCreatedDto, TrialSignupConfigDto, TrialStatusDto } from './trials.dto'
import { TrialFailureEnum } from './trials.enum'
import { TrialExtra, TrialSecrets, TrialsMapper } from './trials.mapper'

/** Trial design §2.5: the caps' check and the signup's insert are one step under this lock, so they never overshoot. */
const CAPS_LOCK = 'trial-signup-caps'
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
/** Slug tokens drawn per signup before giving up: a collision in a space of 7 × 10^8 is already rare. */
const MAX_TOKEN_DRAWS = 5
/** The status poll compares against this when no row matches, so a miss costs what a hit does. */
const NO_ROW_HASH = hashStatusToken(randomUUID())

/** ADR-0014: a 503 keeps a generic message; only the code is specific. */
const unavailable = (code: ErrorCodeEnum) =>
  new AppException(HttpStatus.SERVICE_UNAVAILABLE, code, 'Service unavailable.')

const SIGNUP_SELECT = { id: true, status: true, slugToken: true, createdAt: true } as const

/**
 * Trial design §2 (PLT-5): an anonymous visitor's trial, from the site. Every step is its own `PlatformDb.run` or a
 * call out (Turnstile, Keycloak) between steps, never one inside another; the centre itself is made by
 * `TrialProvisioningRunner` in the background. Logs carry the trial id and codes only: never the typed name, the
 * credentials or the client address.
 */
@Injectable()
export class TrialsService {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly turnstile: TurnstileService,
    private readonly keycloak: KeycloakTrialAccounts,
    private readonly runner: TrialProvisioningRunner,
    private readonly mapper: TrialsMapper,
    private readonly config: AppConfigService,
    private readonly logger: CustomLogger,
  ) {}

  getConfig(): TrialSignupConfigDto {
    return { enabled: this.config.trials.signupEnabled }
  }

  /**
   * Trial design §1.3 steps 1–2: the kill switch, the honeypot, the challenge, then the caps and the row in one step,
   * then the account in Keycloak, disabled until the runner has prepared the centre and confined the account to it (S3).
   * 202 with the credentials, which open nothing until the poll answers `ready`.
   */
  async create(dto: CreateTrialDto, ip: string): Promise<TrialCreatedDto> {
    const trials = this.config.trials
    if (!trials.signupEnabled) throw unavailable(ErrorCodeEnum.TRIAL_SIGNUP_CLOSED)
    // A bot that filled the hidden field learns nothing: the same answer, and nothing is made.
    if (dto.website !== undefined && dto.website !== '') return this.decoy()
    const challenge = await this.turnstile.verify(dto.turnstileToken, TRIAL_CHALLENGE_ACTION)
    if (challenge === TurnstileOutcomeEnum.UNAVAILABLE) throw unavailable(ErrorCodeEnum.TRIAL_CHALLENGE_UNAVAILABLE)
    if (challenge === TurnstileOutcomeEnum.REJECTED) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.TRIAL_CHALLENGE_FAILED,
        'The challenge was not passed.',
      )
    }

    const statusToken = newStatusToken()
    const password = newTrialPassword()
    const clientHash = clientHashOf(trials.clientHashKey, ip)
    const signup = await this.platformDb.run((tx) => this.reserve(tx, dto, clientHash, statusToken))
    const username = this.mapper.trialUsernameOf(signup.slugToken, trials.accountEmailDomain)
    let subject: string
    try {
      subject = await this.keycloak.create({
        email: username,
        password,
        locale: dto.language,
        ...this.mapper.trialAdminNameOf(this.mapper.mapLanguageFromDto(dto.language)),
      })
    } catch (err: unknown) {
      await this.platformDb.run((tx) =>
        tx.trialSignup.update({
          where: { id: signup.id },
          data: { status: TrialStatus.failed, failureCode: ErrorCodeEnum.IDENTITY_UNAVAILABLE },
        }),
      )
      this.logger.warn({ message: 'Trial account not created', code: 'TRIAL_FAILED', trialId: signup.id })
      if (err instanceof AppException) throw err
      throw unavailable(ErrorCodeEnum.IDENTITY_UNAVAILABLE)
    }
    await this.recordSubject(signup.id, subject)
    this.logger.log({ message: 'Trial signup created', code: 'TRIAL_CREATED', trialId: signup.id })
    this.runner.kick()
    return this.mapper.mapTrialCreatedToDto(signup, { statusToken, username, password }, this.extra())
  }

  /** Trial design §2.3: 404 for an unknown id and for a wrong or missing token alike, compared in constant time. */
  async getStatus(trialId: string, token: string | undefined): Promise<TrialStatusDto> {
    const signup = isUUID(trialId)
      ? await this.platformDb.run((tx) =>
          tx.trialSignup.findUnique({
            where: { id: trialId },
            select: { ...SIGNUP_SELECT, statusTokenHash: true },
          }),
        )
      : null
    const matches = statusTokenMatches(token, signup?.statusTokenHash ?? NO_ROW_HASH)
    if (!signup || !matches) throw new NotFoundException('No trial matches this id and token.')
    return this.mapper.mapTrialStatusToDto(signup, this.extra())
  }

  /**
   * Under the caps lock (trial design §2.5): per client in 24 h, platform-wide in the last hour, and active (provisioning
   * or ready, not expired); then the row, with a slug token no signup or centre holds.
   */
  private async reserve(tx: PlatformTx, dto: CreateTrialDto, clientHash: Uint8Array<ArrayBuffer>, statusToken: string) {
    const trials = this.config.trials
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${CAPS_LOCK}, 0))`
    const now = new Date()
    const perClient = await tx.trialSignup.count({
      where: { clientHash, createdAt: { gt: new Date(now.getTime() - DAY_MS) } },
    })
    if (perClient >= trials.maxPerClientDay) {
      throw new AppException(
        HttpStatus.TOO_MANY_REQUESTS,
        ErrorCodeEnum.TRIAL_LIMIT_CLIENT,
        'This client has started as many trials as a day allows.',
      )
    }
    const lastHour = await tx.trialSignup.count({ where: { createdAt: { gt: new Date(now.getTime() - HOUR_MS) } } })
    const active = await tx.trialSignup.count({
      where: {
        status: { in: [TrialStatus.provisioning, TrialStatus.ready] },
        OR: [{ centreId: null }, { centre: { trialExpiresAt: { gt: now } } }],
      },
    })
    if (lastHour >= trials.maxPerHour || active >= trials.maxActive) {
      throw new AppException(
        HttpStatus.TOO_MANY_REQUESTS,
        ErrorCodeEnum.TRIAL_CAPACITY_REACHED,
        'No more trials can start at the moment.',
      )
    }
    return tx.trialSignup.create({
      data: {
        clientHash,
        statusTokenHash: hashStatusToken(statusToken),
        centreName: dto.centreName,
        language: this.mapper.mapLanguageFromDto(dto.language),
        slugToken: await this.freeSlugToken(tx),
        // Explicit, so the rolling windows above compare instants of one clock.
        createdAt: now,
      },
      select: SIGNUP_SELECT,
    })
  }

  /** A token no signup and no centre slug holds yet; the caps lock orders concurrent signups, so it stays free. */
  private async freeSlugToken(tx: PlatformTx): Promise<string> {
    for (let draw = 0; draw < MAX_TOKEN_DRAWS; draw++) {
      const slugToken = newSlugToken()
      const taken =
        (await tx.trialSignup.count({ where: { slugToken } })) +
        (await tx.centre.count({ where: { slug: this.mapper.trialSlugOf(slugToken) } }))
      if (taken === 0) return slugToken
    }
    throw new Error('No free trial slug token was drawn.')
  }

  /**
   * The new account on its signup. When that cannot be saved, the account is deleted again (best effort: no signup row
   * would lead the purge to it by subject) and the signup is marked failed, else the boot sweep fails it; the purge of a
   * failed signup also finds a left account by its username, which the slug token derives.
   */
  private async recordSubject(trialId: string, subject: string): Promise<void> {
    try {
      await this.platformDb.run((tx) =>
        tx.trialSignup.update({ where: { id: trialId }, data: { keycloakSubject: subject } }),
      )
    } catch (err: unknown) {
      this.logger.errorWithCapture(
        { message: 'Trial account not recorded', code: 'TRIAL_FAILED', trialId },
        scrubbedError(err),
      )
      await this.keycloak.deleteCreated(subject).catch(() => {
        this.logger.warn({ message: 'A trial account may be left', code: 'TRIAL_ACCOUNT_LEFT', trialId })
      })
      await this.platformDb
        .run((tx) =>
          tx.trialSignup.updateMany({
            where: { id: trialId, status: TrialStatus.provisioning },
            data: { status: TrialStatus.failed, failureCode: TrialFailureEnum.PROVISIONING_FAILED },
          }),
        )
        .catch(() => undefined)
      throw unavailable(ErrorCodeEnum.IDENTITY_UNAVAILABLE)
    }
  }

  /** The honeypot's answer: shaped like a real one, opening nothing. */
  private decoy(): TrialCreatedDto {
    const slugToken = newSlugToken()
    const secrets: TrialSecrets = {
      statusToken: newStatusToken(),
      username: this.mapper.trialUsernameOf(slugToken, this.config.trials.accountEmailDomain),
      password: newTrialPassword(),
    }
    const signup = { id: randomUUID(), status: TrialStatus.provisioning, slugToken, createdAt: new Date() }
    return this.mapper.mapTrialCreatedToDto(signup, secrets, this.extra())
  }

  private extra(): TrialExtra {
    return {
      baseDomain: (this.config.tenancy.centreBaseDomains[0] ?? '').toLowerCase(),
      publicWeb: this.config.publicWeb,
      lifetimeDays: this.config.trials.lifetimeDays,
    }
  }
}
