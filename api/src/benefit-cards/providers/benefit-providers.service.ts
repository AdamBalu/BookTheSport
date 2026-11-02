import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { BenefitCoverage, BenefitProvider, CheckInMode, Prisma } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { uniqueViolationFields } from '../../common/exceptions/unique-violation'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { effectiveCheckInMode } from '../../tenancy/centre-modules'
import { ConfigScope } from '../../tenancy/config-scope'
import {
  BenefitProviderDto,
  BenefitProvidersDto,
  CreateBenefitProviderDto,
  SetCoverageDto,
  UpdateBenefitProviderDto,
} from './benefit-providers.dto'
import { BenefitProviderFields, BenefitProvidersMapper } from './benefit-providers.mapper'

/** Design §4.2: per centre, enabled or not (a provider is never deleted, ERD Choice 76). */
const PROVIDERS_MAX = 20

const PROVIDER_FIELDS = ['name', 'mark', 'enabled'] as const satisfies readonly (keyof BenefitProviderFields)[]

const pick = (values: BenefitProviderFields): Record<string, unknown> =>
  Object.fromEntries(PROVIDER_FIELDS.map((field) => [field, values[field]]))

/** The coverage of live activities, in their order; an archived activity's row comes back with its restore. */
const LIVE_COVERAGE = {
  where: { activity: { archivedAt: null } },
  orderBy: [{ activity: { sortOrder: 'asc' as const } }, { activityId: 'asc' as const }],
  select: { activityId: true, minutesPerCard: true } as const,
}

/** `benefit_provider_name`, mapped by the model written (ADR-0042). */
async function withNameRule<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (err: unknown) {
    if (uniqueViolationFields(err) !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.BENEFIT_PROVIDER_NAME_TAKEN,
        'Another benefit card provider of this centre already has this name.',
      )
    }
    throw err
  }
}

const coverageValues = (row: BenefitCoverage): Record<string, unknown> => ({
  providerId: row.providerId,
  activityId: row.activityId,
  minutesPerCard: row.minutesPerCard,
})

/**
 * BEN-1: the centre's benefit card providers and how much play one card covers per activity (benefit-cards design §5.1).
 * Runs in the request transaction; every write takes the configuration lock first, so enabling a provider and turning
 * check-in off exclude each other (§2.6).
 */
@Injectable()
export class BenefitProvidersService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: ConfigScope,
    private readonly audit: AuditService,
    private readonly mapper: BenefitProvidersMapper,
  ) {}

  async getAll(): Promise<BenefitProvidersDto> {
    const providers = await this.txHost.tx.benefitProvider.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: { coverage: LIVE_COVERAGE },
    })
    const activities = await this.txHost.tx.activity.findMany({
      where: { archivedAt: null, bookable: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
    })
    return this.mapper.toListDto(providers, { activities, checkInOff: await this.isCheckInOff() })
  }

  /** Created disabled, without coverage; at most 20 per centre. */
  async create(dto: CreateBenefitProviderDto): Promise<BenefitProviderDto> {
    await this.scope.lock()
    if ((await this.txHost.tx.benefitProvider.count()) >= PROVIDERS_MAX) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.BENEFIT_PROVIDER_LIMIT_REACHED,
        'The centre already has the maximum number of benefit card providers.',
      )
    }
    const data = this.mapper.createProviderFromDto(dto, {
      centreId: this.scope.centreId(),
      updatedBy: this.scope.updatedBy(),
    })
    const provider = await withNameRule(() => this.txHost.tx.benefitProvider.create({ data }))
    await this.audit.record(this.txHost.tx, {
      entityType: 'BenefitProvider',
      entityId: provider.id,
      oldValues: null,
      newValues: pick(provider),
    })
    return this.mapper.toDto(provider, { coverage: [] })
  }

  /** The request's keys saved and audited (changed fields only); a save that changes nothing writes nothing. */
  async update(providerId: string, dto: UpdateBenefitProviderDto): Promise<BenefitProviderDto> {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.VALIDATION_FAILED, 'Change at least one field.')
    }
    await this.scope.lock()
    const provider = await this.findProvider(providerId)
    if (dto.enabled === true && (await this.isCheckInOff())) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.BENEFIT_NEEDS_CHECK_IN,
        'A benefit card provider cannot be enabled while check-in is off.',
      )
    }
    const fields = this.mapper.patchProviderFromDto(dto, provider)
    if (PROVIDER_FIELDS.some((field) => provider[field] !== fields[field])) {
      await withNameRule(() =>
        this.txHost.tx.benefitProvider.update({
          where: this.whereProvider(provider.id),
          data: { ...fields, updatedBy: this.scope.updatedBy() },
        }),
      )
      await this.audit.record(this.txHost.tx, {
        entityType: 'BenefitProvider',
        entityId: provider.id,
        oldValues: pick(provider),
        newValues: pick(fields),
      })
    }
    return this.get(provider.id)
  }

  /**
   * Upsert on a value, delete on null, nothing when unchanged (design §5.1). Takes effect for new bookings only: a use
   * keeps its own snapshot (XC-26).
   */
  async setCoverage(providerId: string, activityId: string, dto: SetCoverageDto): Promise<BenefitProviderDto> {
    await this.scope.lock()
    const provider = await this.findProvider(providerId)
    const centreId = this.scope.centreId()
    const activity = await this.txHost.tx.activity.findUniqueOrThrow({
      where: { centreId_id: { centreId, id: activityId } },
      select: { id: true, archivedAt: true },
    })
    if (activity.archivedAt !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CATALOGUE_ITEM_ARCHIVED,
        'The coverage of an archived activity cannot change.',
      )
    }
    const key = { centreId, providerId: provider.id, activityId: activity.id }
    const current = await this.txHost.tx.benefitCoverage.findUnique({ where: { centreId_providerId_activityId: key } })
    if (current === null && dto.minutesPerCard !== null) await this.addCoverage(key, dto.minutesPerCard)
    if (current !== null && dto.minutesPerCard === null) await this.clearCoverage(current)
    if (current !== null && dto.minutesPerCard !== null) await this.replaceCoverage(current, dto.minutesPerCard)
    return this.get(provider.id)
  }

  private async addCoverage(
    key: Pick<BenefitCoverage, 'centreId' | 'providerId' | 'activityId'>,
    minutesPerCard: number,
  ): Promise<void> {
    const created = await this.txHost.tx.benefitCoverage.create({
      data: { ...key, minutesPerCard, updatedBy: this.scope.updatedBy() },
    })
    await this.recordCoverage(created.id, null, coverageValues(created))
  }

  private async clearCoverage(current: BenefitCoverage): Promise<void> {
    await this.txHost.tx.benefitCoverage.delete({ where: { id: current.id } })
    await this.recordCoverage(current.id, coverageValues(current), null)
  }

  private async replaceCoverage(current: BenefitCoverage, minutesPerCard: number): Promise<void> {
    if (current.minutesPerCard === minutesPerCard) return
    await this.txHost.tx.benefitCoverage.update({
      where: { id: current.id },
      data: { minutesPerCard, updatedBy: this.scope.updatedBy() },
    })
    await this.recordCoverage(current.id, { minutesPerCard: current.minutesPerCard }, { minutesPerCard })
  }

  private recordCoverage(
    id: number,
    oldValues: Record<string, unknown> | null,
    newValues: Record<string, unknown> | null,
  ): Promise<void> {
    return this.audit.record(this.txHost.tx, {
      entityType: 'BenefitCoverage',
      entityId: String(id),
      oldValues,
      newValues,
    })
  }

  private async get(providerId: string): Promise<BenefitProviderDto> {
    const provider = await this.txHost.tx.benefitProvider.findUniqueOrThrow({
      where: this.whereProvider(providerId),
      include: { coverage: LIVE_COVERAGE },
    })
    return this.mapper.toDto(provider, { coverage: provider.coverage })
  }

  /** Another centre's id → 404 (XC-3). */
  private findProvider(providerId: string): Promise<BenefitProvider> {
    return this.txHost.tx.benefitProvider.findUniqueOrThrow({ where: this.whereProvider(providerId) })
  }

  private whereProvider(providerId: string): Prisma.BenefitProviderWhereUniqueInput {
    return { centreId_id: { centreId: this.scope.centreId(), id: providerId } }
  }

  private async isCheckInOff(): Promise<boolean> {
    const settings = await this.txHost.tx.centreSettings.findUniqueOrThrow({
      where: { centreId: this.scope.centreId() },
      select: { checkInMode: true, centre: { select: { moduleCheckIn: true } } },
    })
    return effectiveCheckInMode(settings.checkInMode, settings.centre) === CheckInMode.off
  }
}
