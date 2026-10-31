import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { AddOn, Prisma } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { isVatRateOf } from '../../pricing/vat-rates'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { ActivitiesService } from '../activities/activities.service'
import {
  CATALOGUE_LIMITS,
  CatalogueScope,
  itemArchived,
  limitReached,
  nextSortOrder,
  withNameRule,
} from '../catalogue-scope'
import { AddOnDto, AddOnQueryDto, CreateAddOnDto, UpdateAddOnDto } from './add-ons.dto'
import { AddOnsMapper } from './add-ons.mapper'

/** The audited columns (ADR-0028). */
const AUDITED_FIELDS = [
  'activityId',
  'name',
  'sortOrder',
  'priceMinor',
  'unit',
  'onlineEnabled',
  'vatRateBp',
] as const satisfies readonly (keyof AddOn)[]

const pick = (values: Pick<AddOn, (typeof AUDITED_FIELDS)[number]>): Record<string, unknown> =>
  Object.fromEntries(AUDITED_FIELDS.map((field) => [field, values[field]]))

const ORDER_BY: Prisma.AddOnOrderByWithRelationInput[] = [{ sortOrder: 'asc' }, { id: 'asc' }]

const nameTaken = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.ADD_ON_NAME_TAKEN,
    'Another add-on of this activity already has this name.',
  )

/** RES-5: an activity's add-ons, no stock (design §2.3, §5). */
@Injectable()
export class AddOnsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: CatalogueScope,
    private readonly activities: ActivitiesService,
    private readonly audit: AuditService,
    private readonly mapper: AddOnsMapper,
  ) {}

  /** An archived activity's add-ons stay readable. Another centre's activity id → 404 (XC-3). */
  async getAll(activityId: string, query: AddOnQueryDto): Promise<{ data: AddOnDto[]; total: number }> {
    await this.activities.findActivities([activityId])
    const where: Prisma.AddOnWhereInput = {
      activityId,
      ...(query.includeArchived === true ? {} : { archivedAt: null }),
    }
    const addOns = await this.txHost.tx.addOn.findMany({
      where,
      orderBy: ORDER_BY,
      take: query.pageSize,
      skip: query.pageNumber * query.pageSize,
    })
    const total = await this.txHost.tx.addOn.count({ where })
    return { data: this.mapper.mapArrayAddOnToDto(addOns), total }
  }

  /** Appended last; the activity must not be archived; at most 30 non-archived add-ons per activity. */
  async create(activityId: string, dto: CreateAddOnDto): Promise<AddOnDto> {
    await this.scope.lock()
    this.assertVatRate(dto.vatRateBp)
    await this.assertActivityOpen(activityId)
    await this.assertBelowLimit(activityId)
    const max = await this.txHost.tx.addOn.aggregate({ where: { activityId }, _max: { sortOrder: true } })
    const data = this.mapper.createAddOnFromDto(dto, {
      centreId: this.scope.centreId(),
      activityId,
      sortOrder: nextSortOrder(max),
      updatedBy: this.scope.updatedBy(),
    })
    const addOn = await withNameRule(() => this.txHost.tx.addOn.create({ data }), nameTaken)
    await this.audit.record(this.txHost.tx, {
      entityType: 'AddOn',
      entityId: addOn.id,
      oldValues: null,
      newValues: pick(addOn),
    })
    return this.mapper.mapAddOnToDto(addOn)
  }

  async update(addOnId: string, dto: UpdateAddOnDto): Promise<AddOnDto> {
    await this.scope.lock()
    this.assertVatRate(dto.vatRateBp)
    const addOn = await this.findAddOn(addOnId)
    const settings = this.mapper.patchAddOnFromDto(dto, addOn)
    const updated = await withNameRule(
      () =>
        this.txHost.tx.addOn.update({
          where: this.whereId(addOnId),
          data: { ...settings, updatedBy: this.scope.updatedBy() },
        }),
      nameTaken,
    )
    await this.audit.record(this.txHost.tx, {
      entityType: 'AddOn',
      entityId: addOn.id,
      oldValues: pick(addOn),
      newValues: pick(updated),
    })
    return this.mapper.mapAddOnToDto(updated)
  }

  async archive(addOnId: string): Promise<AddOnDto> {
    return this.setArchived(addOnId, true)
  }

  /** Idempotent; the activity must not be archived, the name not taken meanwhile, and the limit applies. */
  async restore(addOnId: string): Promise<AddOnDto> {
    return this.setArchived(addOnId, false)
  }

  private async setArchived(addOnId: string, archived: boolean): Promise<AddOnDto> {
    await this.scope.lock()
    const addOn = await this.findAddOn(addOnId)
    await this.scope.setArchived({ entityType: 'AddOn', ...addOn }, archived, async (archivedAt) => {
      if (archivedAt === null) {
        await this.assertActivityOpen(addOn.activityId)
        await this.assertBelowLimit(addOn.activityId)
      }
      await withNameRule(
        () =>
          this.txHost.tx.addOn.update({
            where: this.whereId(addOnId),
            data: { archivedAt, updatedBy: this.scope.updatedBy() },
          }),
        nameTaken,
      )
    })
    return this.mapper.mapAddOnToDto(await this.findAddOn(addOnId))
  }

  /** A rate of the currency's curated list (ADR-0046); absent or null leaves the add-on on the list's rate. */
  private assertVatRate(vatRateBp: number | null | undefined): void {
    if (vatRateBp === undefined || vatRateBp === null || isVatRateOf(this.scope.currency(), vatRateBp)) return
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      ErrorCodeEnum.INVALID_VAT_RATE,
      'The VAT rate must be one of the rates of the centre currency.',
    )
  }

  private async assertActivityOpen(activityId: string): Promise<void> {
    const [activity] = await this.activities.findActivities([activityId])
    if (activity?.archivedAt !== null) throw itemArchived('An archived activity gets no new add-ons.')
  }

  private async assertBelowLimit(activityId: string): Promise<void> {
    const active = await this.txHost.tx.addOn.count({ where: { activityId, archivedAt: null } })
    if (active >= CATALOGUE_LIMITS.addOnsPerActivity) {
      throw limitReached('The activity already has the maximum number of add-ons.')
    }
  }

  private findAddOn(addOnId: string): Promise<AddOn> {
    return this.txHost.tx.addOn.findUniqueOrThrow({ where: this.whereId(addOnId) })
  }

  private whereId(addOnId: string): Prisma.AddOnWhereUniqueInput {
    return { centreId_id: { centreId: this.scope.centreId(), id: addOnId } }
  }
}
