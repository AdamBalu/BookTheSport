import { Injectable } from '@nestjs/common'

import { Currency, Language, Prisma, TrialSignup, TrialStatus } from '../../../generated/prisma'
import { LanguageEnum } from '../../centre/centre-context.enum'
import { PublicWebConfigData } from '../../config/app-config.service'
import { webOriginOf } from '../../utils/web-origin.utils'
import { BASE_LOOK } from '../centres/platform-centre.mapper'
import { TRIAL_SLUG_PREFIX } from '../centres/reserved-slugs'
import { TrialCreatedDto, TrialStatusDto } from './trials.dto'
import { TrialStatusEnum } from './trials.enum'

const DAY_MS = 86_400_000
/** Trial centres are Czech centres for now: the product's first market (trial design §1.2). */
const TRIAL_TIMEZONE = 'Europe/Prague'
const TRIAL_CURRENCY = Currency.CZK

const STATUSES: Record<TrialStatus, TrialStatusEnum> = {
  [TrialStatus.provisioning]: TrialStatusEnum.PROVISIONING,
  [TrialStatus.ready]: TrialStatusEnum.READY,
  [TrialStatus.failed]: TrialStatusEnum.FAILED,
}

const LANGUAGES: Record<LanguageEnum, Language> = { [LanguageEnum.CS]: Language.cs, [LanguageEnum.EN]: Language.en }

/**
 * The trial account's name (the realm requires one, and the visitor gives none): a role, not a person, in the page's
 * language, as the sample writer names an owner without one.
 */
const ADMIN_NAMES: Record<Language, { firstName: string; lastName: string }> = {
  [Language.cs]: { firstName: 'Správce', lastName: 'centra' },
  [Language.en]: { firstName: 'Centre', lastName: 'admin' },
}

/** What a trial's answers are built from besides the signup row. */
export interface TrialExtra {
  /** The first `CENTRE_BASE_DOMAINS` entry: a trial is served at `trial-<token>.<it>`. */
  baseDomain: string
  publicWeb: PublicWebConfigData
  lifetimeDays: number
}

/** The answer of `POST /trials`, beside the row: what exists only in it. */
export interface TrialSecrets {
  statusToken: string
  username: string
  password: string
}

type SignupForDto = Pick<TrialSignup, 'id' | 'status' | 'slugToken' | 'createdAt'>

@Injectable()
export class TrialsMapper {
  /** Trial design §3.1: the slug `trial-<token>`. */
  trialSlugOf(slugToken: string): string {
    return `${TRIAL_SLUG_PREFIX}${slugToken}`
  }

  /** Trial design §3.1: the account's e-mail and username. */
  trialUsernameOf(slugToken: string, accountEmailDomain: string): string {
    return `${slugToken}@${accountEmailDomain}`
  }

  /** `TRIAL_LIFETIME_DAYS` after the signup: the answer and the centre's `trialExpiresAt` name the same instant. */
  trialExpiresAt(createdAt: Date, lifetimeDays: number): Date {
    return new Date(createdAt.getTime() + lifetimeDays * DAY_MS)
  }

  trialAdminNameOf(language: Language): { firstName: string; lastName: string } {
    return ADMIN_NAMES[language]
  }

  mapLanguageFromDto(language: LanguageEnum): Language {
    return LANGUAGES[language]
  }

  mapTrialCreatedToDto(signup: SignupForDto, secrets: TrialSecrets, extra: TrialExtra): TrialCreatedDto {
    const { status, url, expiresAt } = this.mapTrialStatusToDto(signup, extra)
    return { trialId: signup.id, ...secrets, status, url, expiresAt }
  }

  mapTrialStatusToDto(signup: SignupForDto, extra: TrialExtra): TrialStatusDto {
    const host = `${this.trialSlugOf(signup.slugToken)}.${extra.baseDomain}`
    return {
      status: STATUSES[signup.status],
      url: `${webOriginOf(extra.publicWeb, host)}/`,
      expiresAt: this.trialExpiresAt(signup.createdAt, extra.lifetimeDays),
    }
  }

  /** Trial design §1.3 step 3: the typed name, its own slug, the page's language and the base look; no address. */
  createTrialCentreFromSignup(
    signup: Pick<TrialSignup, 'centreName' | 'language' | 'slugToken'>,
  ): Prisma.CentreCreateInput {
    return {
      name: signup.centreName,
      slug: this.trialSlugOf(signup.slugToken),
      customDomain: null,
      currency: TRIAL_CURRENCY,
      defaultLanguage: signup.language,
      timezone: TRIAL_TIMEZONE,
      updatedBy: null,
      site: { create: { ...BASE_LOOK, updatedBy: null } },
    }
  }
}
