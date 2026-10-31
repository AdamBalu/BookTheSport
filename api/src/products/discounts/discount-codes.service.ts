import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { fromLocalDate, toLocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { ConfigScope } from '../../tenancy/config-scope'
import { generateDiscountCode } from './discount-code-generator'
import {
  CreateDiscountCodeDto,
  DiscountCodeDto,
  DiscountCodeQueryDto,
  PERCENT_MAX,
  UpdateDiscountCodeDto,
} from './discount-codes.dto'
import { DiscountKindEnum } from './discount-codes.enum'
import { DiscountCodesMapper, DiscountCodeWithRule, WITH_RULE } from './discount-codes.mapper'

const LAST_4 = -4

const ORDER_BY: Prisma.DiscountCodeOrderByWithRelationInput[] = [
  { archivedAt: { sort: 'asc', nulls: 'first' } },
  { createdAt: 'asc' },
  { id: 'asc' },
]

const invalid = (message: string) => new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.VALIDATION_FAILED, message)

const windowInvalid = () => invalid('A code’s end date must not precede its start date.')

const dateOf = (value: string | undefined): Date | null => (value === undefined ? null : fromLocalDate(value))
const auditDate = (value: Date | null): string | null => (value === null ? null : toLocalDate(value))

/**
 * VOU-3: the centre's discount codes (passes design §2.5). Each code has its own rule, the engine's input. Runs in the
 * request transaction; every write takes the configuration lock first. An audit value holds the code's last 4 only.
 */
@Injectable()
export class DiscountCodesService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: ConfigScope,
    private readonly audit: AuditService,
    private readonly mapper: DiscountCodesMapper,
  ) {}

  /** Live codes first, then the archived tail when asked for. */
  async getAll(query: DiscountCodeQueryDto): Promise<DiscountCodeDto[]> {
    const codes = await this.txHost.tx.discountCode.findMany({
      where: query.includeArchived === true ? {} : { archivedAt: null },
      orderBy: ORDER_BY,
      include: WITH_RULE,
    })
    return codes.map((code) => this.mapper.mapDiscountCodeToDto(code))
  }

  async create(dto: CreateDiscountCodeDto): Promise<DiscountCodeDto> {
    await this.scope.lock()
    if (dto.kind === DiscountKindEnum.PERCENT && dto.value > PERCENT_MAX) {
      throw invalid('A percent discount is at most 100 %.')
    }
    if (dto.validFrom !== undefined && dto.validTo !== undefined && dto.validFrom > dto.validTo) throw windowInvalid()
    if (dto.activityId !== undefined) await this.assertDiscountable(dto.activityId)
    const centreId = this.scope.centreId()
    const updatedBy = this.scope.updatedBy()
    const [validFrom, validTo] = [dateOf(dto.validFrom), dateOf(dto.validTo)]
    const kind = this.mapper.kindOfDto(dto.kind)
    const activityId = dto.activityId ?? null
    const rule = await this.txHost.tx.discountRule.create({
      data: { centreId, activityId, kind, value: dto.value, validFrom, validTo, updatedBy },
      select: { id: true },
    })
    const [maxUses, maxUsesPerCustomer] = [dto.maxUses ?? null, dto.maxUsesPerCustomer ?? null]
    const { id, code } = await this.txHost.tx.discountCode.create({
      data: {
        centreId,
        discountRuleId: rule.id,
        code: await this.freeCode(dto.prefix),
        validFrom,
        validTo,
        maxUses,
        maxUsesPerCustomer,
        updatedBy,
      },
      select: { id: true, code: true },
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'DiscountCode',
      entityId: id,
      oldValues: null,
      newValues: {
        discountRuleId: rule.id,
        kind,
        value: dto.value,
        activityId,
        validFrom: auditDate(validFrom),
        validTo: auditDate(validTo),
        maxUses,
        maxUsesPerCustomer,
        codeLast4: code.slice(LAST_4),
      },
    })
    return this.mapper.mapDiscountCodeToDto(await this.findCode(id))
  }

  /**
   * `validTo` and `maxUses` only, archived or not (G-V3); `version` moves, so a confirmation that read the old limit
   * loses (design §2.5). The rule's end moves with the code's: the rule exists for this code alone.
   */
  async update(discountCodeId: string, dto: UpdateDiscountCodeDto): Promise<DiscountCodeDto> {
    await this.scope.lock()
    const current = await this.findCode(discountCodeId)
    const validTo =
      dto.validTo === undefined ? current.validTo : dto.validTo === null ? null : fromLocalDate(dto.validTo)
    const maxUses = dto.maxUses === undefined ? current.maxUses : dto.maxUses
    if (validTo !== null && current.validFrom !== null && validTo < current.validFrom) throw windowInvalid()
    if (maxUses !== null && maxUses < current._count.redemptions) {
      throw invalid('The limit must not be lower than the uses so far.')
    }
    await this.write(current, { validTo, maxUses })
    await this.txHost.tx.discountRule.update({
      where: { centreId_id: { centreId: this.scope.centreId(), id: current.discountRuleId } },
      data: { validTo, updatedBy: this.scope.updatedBy() },
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'DiscountCode',
      entityId: current.id,
      oldValues: { validTo: auditDate(current.validTo), maxUses: current.maxUses },
      newValues: { validTo: auditDate(validTo), maxUses },
    })
    return this.mapper.mapDiscountCodeToDto(await this.findCode(current.id))
  }

  /** Idempotent, and final: what was sold with the code keeps its terms (XC-26). */
  async archive(discountCodeId: string): Promise<DiscountCodeDto> {
    await this.scope.lock()
    const current = await this.findCode(discountCodeId)
    if (current.archivedAt !== null) return this.mapper.mapDiscountCodeToDto(current)
    const archivedAt = new Date()
    await this.write(current, { archivedAt })
    await this.txHost.tx.discountRule.update({
      where: { centreId_id: { centreId: this.scope.centreId(), id: current.discountRuleId } },
      data: { archivedAt, updatedBy: this.scope.updatedBy() },
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'DiscountCode',
      entityId: current.id,
      oldValues: { archivedAt: null },
      newValues: { archivedAt },
    })
    return this.mapper.mapDiscountCodeToDto(await this.findCode(current.id))
  }

  private async write(current: DiscountCodeWithRule, data: Prisma.DiscountCodeUpdateInput): Promise<void> {
    await this.txHost.tx.discountCode.update({
      where: this.whereId(current.id),
      data: { ...data, version: { increment: 1 }, updatedBy: this.scope.updatedBy() },
    })
  }

  /** Random, and checked under the lock: a clash with any code of the centre, archived too, draws again. */
  private async freeCode(prefix: string | undefined): Promise<string> {
    let code = generateDiscountCode(prefix)
    while ((await this.txHost.tx.discountCode.count({ where: { code } })) > 0) code = generateDiscountCode(prefix)
    return code
  }

  /** Unknown or foreign → 404 (XC-3), archived → 409; a discount is on court time, so never on a non-bookable service. */
  private async assertDiscountable(activityId: string): Promise<void> {
    const activity = await this.txHost.tx.activity.findUniqueOrThrow({
      where: { centreId_id: { centreId: this.scope.centreId(), id: activityId } },
      select: { archivedAt: true, bookable: true },
    })
    if (activity.archivedAt !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CATALOGUE_ITEM_ARCHIVED,
        'An archived activity cannot get a discount code.',
      )
    }
    if (!activity.bookable) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.ACTIVITY_NOT_BOOKABLE,
        'A service that is not booked cannot get a discount code.',
      )
    }
  }

  /** Another centre's or an unknown id → 404 (XC-3). */
  private findCode(discountCodeId: string): Promise<DiscountCodeWithRule> {
    return this.txHost.tx.discountCode.findUniqueOrThrow({ where: this.whereId(discountCodeId), include: WITH_RULE })
  }

  private whereId(discountCodeId: string): Prisma.DiscountCodeWhereUniqueInput {
    return { centreId_id: { centreId: this.scope.centreId(), id: discountCodeId } }
  }
}
