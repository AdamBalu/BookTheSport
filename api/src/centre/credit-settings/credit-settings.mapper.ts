import { Injectable } from '@nestjs/common'

import { CentreSettings, Currency } from '../../../generated/prisma'
import { CreditSettingsDto, PatchCreditSettingsDto } from './credit-settings.dto'

/** The values an admin edits, as the columns have them. */
export type CreditSettingsFields = Pick<
  CentreSettings,
  | 'creditTopUpPresetsMinor'
  | 'creditCustomAmountAllowed'
  | 'creditCustomMinMinor'
  | 'creditCustomMaxMinor'
  | 'creditExpiryMonths'
  | 'creditPayoutAllowed'
>

@Injectable()
export class CreditSettingsMapper {
  mapCreditSettingsToDto(fields: CreditSettingsFields, extra: { currency: Currency }): CreditSettingsDto {
    return {
      presetsMinor: fields.creditTopUpPresetsMinor,
      customAllowed: fields.creditCustomAmountAllowed,
      customMinMinor: fields.creditCustomMinMinor,
      customMaxMinor: fields.creditCustomMaxMinor,
      expiryMonths: fields.creditExpiryMonths,
      payoutAllowed: fields.creditPayoutAllowed,
      currency: extra.currency,
    }
  }

  /** The fields with the request's keys applied. */
  patchCreditSettingsFromDto(dto: PatchCreditSettingsDto, fields: CreditSettingsFields): CreditSettingsFields {
    return {
      creditTopUpPresetsMinor: dto.presetsMinor ?? fields.creditTopUpPresetsMinor,
      creditCustomAmountAllowed: dto.customAllowed ?? fields.creditCustomAmountAllowed,
      creditCustomMinMinor: dto.customMinMinor ?? fields.creditCustomMinMinor,
      creditCustomMaxMinor: dto.customMaxMinor ?? fields.creditCustomMaxMinor,
      creditExpiryMonths: dto.expiryMonths === undefined ? fields.creditExpiryMonths : dto.expiryMonths,
      creditPayoutAllowed: dto.payoutAllowed ?? fields.creditPayoutAllowed,
    }
  }
}
