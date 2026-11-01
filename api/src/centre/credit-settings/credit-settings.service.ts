import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { creditDefaults } from '../../sales/credit/credit-rules'
import { ConfigScope } from '../../tenancy/config-scope'
import { CreditSettingsDto, PatchCreditSettingsDto } from './credit-settings.dto'
import { CreditSettingsFields, CreditSettingsMapper } from './credit-settings.mapper'

const SETTINGS_SELECT = {
  id: true,
  creditTopUpPresetsMinor: true,
  creditCustomAmountAllowed: true,
  creditCustomMinMinor: true,
  creditCustomMaxMinor: true,
  creditExpiryMonths: true,
  creditPayoutAllowed: true,
} as const

const auditedFields = (fields: CreditSettingsFields): Record<string, unknown> => ({
  presetsMinor: fields.creditTopUpPresetsMinor,
  customAllowed: fields.creditCustomAmountAllowed,
  customMinMinor: fields.creditCustomMinMinor,
  customMaxMinor: fields.creditCustomMaxMinor,
  expiryMonths: fields.creditExpiryMonths,
  payoutAllowed: fields.creditPayoutAllowed,
})

/**
 * CRD-1, CRD-5 (credit design §2.3, §2.7, §2.8): what a centre lets its customers top up, whether credit expires and
 * whether the desk pays it out. A new centre starts with all of it off, so it promises nothing until its admin decides.
 */
@Injectable()
export class CreditSettingsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: ConfigScope,
    private readonly audit: AuditService,
    private readonly mapper: CreditSettingsMapper,
  ) {}

  async get(): Promise<CreditSettingsDto> {
    return this.toDto(await this.read())
  }

  /** Autosave of one field, under the configuration lock, so two fields saved at once both see the other's value. */
  async patch(dto: PatchCreditSettingsDto): Promise<CreditSettingsDto> {
    await this.scope.lock()
    const { id, ...current } = await this.read()
    if (Object.values(dto).every((value) => value === undefined)) return this.toDto(current)
    const fields = this.withDefaultRange(this.mapper.patchCreditSettingsFromDto(dto, current))
    assertRange(fields)
    const saved = await this.txHost.tx.centreSettings.update({
      where: { id },
      data: {
        ...fields,
        // A rule changed and changed back leaves the same date: a warning from before it proves nothing (credit design §2.8).
        ...(fields.creditExpiryMonths === current.creditExpiryMonths ? {} : { creditExpiryChangedAt: new Date() }),
        updatedBy: this.scope.updatedBy(),
      },
      select: SETTINGS_SELECT,
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'CreditSettings',
      entityId: id,
      oldValues: auditedFields(current),
      newValues: auditedFields(saved),
    })
    return this.toDto(saved)
  }

  private read() {
    return this.txHost.tx.centreSettings.findUniqueOrThrow({
      where: { centreId: this.scope.centreId() },
      select: SETTINGS_SELECT,
    })
  }

  /** A custom amount needs its range (CHECK `centre_settings_credit_custom`): what is unset starts at the currency's. */
  private withDefaultRange(fields: CreditSettingsFields): CreditSettingsFields {
    if (!fields.creditCustomAmountAllowed) return fields
    const defaults = creditDefaults(this.scope.currency())
    return {
      ...fields,
      creditCustomMinMinor: fields.creditCustomMinMinor ?? defaults.minMinor,
      creditCustomMaxMinor: fields.creditCustomMaxMinor ?? defaults.maxMinor,
    }
  }

  private toDto(fields: CreditSettingsFields): CreditSettingsDto {
    return this.mapper.mapCreditSettingsToDto(fields, { currency: this.scope.currency() })
  }
}

function assertRange({ creditCustomMinMinor: min, creditCustomMaxMinor: max }: CreditSettingsFields): void {
  if (min !== null && max !== null && max < min)
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      ErrorCodeEnum.VALIDATION_FAILED,
      'The largest custom amount cannot be below the smallest.',
    )
}
