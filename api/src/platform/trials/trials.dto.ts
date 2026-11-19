import { ApiProperty } from '@nestjs/swagger'
import { IsEnum, IsString, Length, MaxLength } from 'class-validator'

import { LanguageEnum } from '../../centre/centre-context.enum'
import { NoControlCharacters } from '../../common/validation/no-control-characters.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { SingleLine } from '../centres/platform-centre.dto'
import { TrialStatusEnum } from './trials.enum'

const CENTRE_NAME_MIN = 2
const CENTRE_NAME_MAX = 80
const TURNSTILE_TOKEN_MAX = 2048

/** Trial design §2.2: the one thing a visitor types, plus what the site page adds. */
export class CreateTrialDto {
  /** NFC, folded to one line and trimmed; the trial centre's display name. */
  @ApiProperty({ minLength: CENTRE_NAME_MIN, maxLength: CENTRE_NAME_MAX })
  @SingleLine()
  @IsString()
  @Length(CENTRE_NAME_MIN, CENTRE_NAME_MAX)
  @NoControlCharacters()
  centreName: string

  /** The site page's language: the centre's default language and the account's Keycloak locale. */
  @ApiProperty({ enum: LanguageEnum, enumName: 'Language' })
  @IsEnum(LanguageEnum)
  language: LanguageEnum

  /** The Cloudflare Turnstile widget's answer (action `trial`). */
  @ApiProperty({ minLength: 1, maxLength: TURNSTILE_TOKEN_MAX })
  @IsString()
  @Length(1, TURNSTILE_TOKEN_MAX)
  turnstileToken: string

  /** A honeypot the site hides from people: any value answers a decoy 202 and creates nothing. */
  @ApiProperty({ required: false, maxLength: TURNSTILE_TOKEN_MAX })
  @NotRequired()
  @IsString()
  @MaxLength(TURNSTILE_TOKEN_MAX)
  website?: string
}

/** Trial design §2.2: answered once. The password and `statusToken` exist only in this answer (`no-store`). */
export class TrialCreatedDto {
  @ApiProperty({ format: 'uuid' })
  trialId: string

  /** The `x-trial-token` of `GET /trials/{trialId}`: base64url of 32 bytes. */
  @ApiProperty()
  statusToken: string

  @ApiProperty({ enum: TrialStatusEnum, enumName: 'TrialStatus' })
  status: TrialStatusEnum

  /** The sign-in name: `<token>@<trial account domain>`, an address that receives nothing. */
  @ApiProperty()
  username: string

  @ApiProperty()
  password: string

  /** The trial centre's web origin, with a trailing slash. */
  @ApiProperty()
  url: string

  @ApiProperty({ type: Date })
  expiresAt: Date
}

/** Trial design §2.3: what the site polls while the centre is being prepared. */
export class TrialStatusDto {
  @ApiProperty({ enum: TrialStatusEnum, enumName: 'TrialStatus' })
  status: TrialStatusEnum

  @ApiProperty()
  url: string

  @ApiProperty({ type: Date })
  expiresAt: Date
}

/** Trial design §10: the site shows the trial form only while signups are open. */
export class TrialSignupConfigDto {
  @ApiProperty()
  enabled: boolean
}
