import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { GroupJoinRule, Prisma, Product, ProductKind, ProductStatus } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { todayIn, toLocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { isVatRateOf } from '../../pricing/vat-rates'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { ConfigScope } from '../../tenancy/config-scope'
import { kindsOn, requireKind } from '../sales/sold-product'
import {
  assertItemCount,
  assertKindColumns,
  assertNoVoucherStart,
  assertNoVoucherVat,
  productInvalid,
} from './product-rules'
import {
  CreateProductDto,
  ProductDto,
  ProductItemInputDto,
  ProductQueryDto,
  ReplaceProductItemsDto,
  UpdateProductDto,
} from './products.dto'
import { ProductSettings, ProductsMapper, ProductWithItems, WITH_ITEMS } from './products.mapper'

/** The audited columns: what a future sale takes (XC-26, ADM-5). */
const AUDITED_FIELDS = [
  'name',
  'priceMinor',
  'vatRateBp',
  'soldOnline',
  'soldAtDesk',
  'validityMonths',
  'validUntilDate',
  'periodMonths',
  'grantsGroupId',
  'horizonDays',
  'freeTimeActivityId',
  'freeMinutesPerPeriod',
  'voucherValueMinor',
  'startChoice',
  'startChoiceDays',
] as const satisfies readonly (keyof ProductSettings)[]

interface ItemRow {
  activityId: string
  uses: number
  minutesPerUse: number
}

/** Dates as the centre-local day they name, not as a UTC midnight instant. */
const auditValue = (value: unknown): unknown => (value instanceof Date ? toLocalDate(value) : value)

const pick = (values: ProductSettings): Record<string, unknown> =>
  Object.fromEntries(AUDITED_FIELDS.map((field) => [field, auditValue(values[field])]))

/** In one order, so an unchanged list writes no entry. */
const auditedItems = (items: ItemRow[]): ItemRow[] =>
  items
    .map(({ activityId, uses, minutesPerUse }) => ({ activityId, uses, minutesPerUse }))
    .sort((a, b) => a.activityId.localeCompare(b.activityId))

const ORDER_BY: Prisma.ProductOrderByWithRelationInput[] = [{ status: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }]

const archived = (message: string) =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CATALOGUE_ITEM_ARCHIVED, message)

/**
 * PAS-1, MEM-1, VOU-1: the centre's products (passes design §2.1). Runs in the request transaction; every write takes
 * the configuration lock first, so a product never sees an activity or a group change under it. Editing reaches future
 * sales only (XC-26): everything a customer holds copied its terms at sale.
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: ConfigScope,
    private readonly centres: CentreContextStore,
    private readonly audit: AuditService,
    private readonly mapper: ProductsMapper,
  ) {}

  /** Live products first, then the archived tail when asked for. A kind whose module is off isn't listed (§7.3). */
  async getAll(query: ProductQueryDto): Promise<ProductDto[]> {
    const wanted = this.mapper.kindOfDto(query.kind)
    const products = await this.txHost.tx.product.findMany({
      where: {
        kind: { in: kindsOn(this.centres.modules()).filter((kind) => kind === wanted) },
        ...(query.includeArchived === true ? {} : { status: ProductStatus.active }),
      },
      orderBy: ORDER_BY,
      include: WITH_ITEMS,
    })
    return products.map((product) => this.mapper.mapProductToDto(product))
  }

  async create(dto: CreateProductDto): Promise<ProductDto> {
    await this.scope.lock()
    const kind = this.mapper.kindOfDto(dto.kind)
    requireKind(this.centres.modules(), kind)
    const settings = this.mapper.createSettingsFromDto(dto)
    assertNoVoucherVat(kind, dto.vatRateBp)
    if (kind !== ProductKind.gift_voucher && dto.vatRateBp === undefined) {
      throw productInvalid('A pass and a membership need a VAT rate.')
    }
    assertKindColumns(kind, settings)
    assertItemCount(kind, dto.items?.length ?? 0)
    this.assertVatRate(kind, settings.vatRateBp)
    this.assertNotPast(settings.validUntilDate)
    await this.assertReferences(settings)
    const items = await this.itemRows(dto.items ?? [])
    const centreId = this.scope.centreId()
    const { id } = await this.txHost.tx.product.create({
      data: { centreId, kind, ...settings, updatedBy: this.scope.updatedBy() },
      select: { id: true },
    })
    await this.txHost.tx.productPassItem.createMany({
      data: items.map((item) => ({ ...item, centreId, productId: id })),
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'Product',
      entityId: id,
      oldValues: null,
      newValues: { kind, ...pick(settings), items: auditedItems(items) },
    })
    return this.mapper.mapProductToDto(await this.findProduct(id))
  }

  /** The request's keys merged in and validated whole, saved and audited (changed fields only). */
  async update(productId: string, dto: UpdateProductDto): Promise<ProductDto> {
    await this.scope.lock()
    const product = await this.findEditable(productId)
    assertNoVoucherVat(product.kind, dto.vatRateBp)
    assertNoVoucherStart(product.kind, dto.startChoiceDays)
    const settings = this.mapper.patchProductFromDto(dto, product)
    assertKindColumns(product.kind, settings)
    if (dto.vatRateBp !== undefined) this.assertVatRate(product.kind, dto.vatRateBp)
    if (dto.validUntilDate) this.assertNotPast(settings.validUntilDate)
    await this.assertReferences({
      grantsGroupId: dto.grantsGroupId ?? null,
      freeTimeActivityId: dto.freeTimeActivityId ?? null,
    })
    await this.txHost.tx.product.update({
      where: this.whereId(product.id),
      data: { ...settings, updatedBy: this.scope.updatedBy() },
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'Product',
      entityId: product.id,
      oldValues: pick(product),
      newValues: pick(settings),
    })
    return this.mapper.mapProductToDto(await this.findProduct(product.id))
  }

  /** The whole list; each item's `minutesPerUse` is its activity's `minMinutes` now (design §2.1). */
  async replaceItems(productId: string, dto: ReplaceProductItemsDto): Promise<ProductDto> {
    await this.scope.lock()
    const product = await this.findEditable(productId)
    assertItemCount(product.kind, dto.items.length)
    const items = await this.itemRows(dto.items)
    const centreId = this.scope.centreId()
    await this.txHost.tx.productPassItem.deleteMany({ where: { productId: product.id } })
    await this.txHost.tx.productPassItem.createMany({
      data: items.map((item) => ({ ...item, centreId, productId: product.id })),
    })
    await this.txHost.tx.product.update({
      where: this.whereId(product.id),
      data: { updatedBy: this.scope.updatedBy() },
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'Product',
      entityId: product.id,
      oldValues: { items: auditedItems(product.items) },
      newValues: { items: auditedItems(items) },
    })
    return this.mapper.mapProductToDto(await this.findProduct(product.id))
  }

  /** Idempotent. Nothing sold is deleted, and what exists runs its course (design §2.1). */
  archive(productId: string): Promise<ProductDto> {
    return this.setStatus(productId, ProductStatus.archived)
  }

  /** Idempotent; 409 CATALOGUE_ITEM_ARCHIVED when something it names has been archived meanwhile. */
  restore(productId: string): Promise<ProductDto> {
    return this.setStatus(productId, ProductStatus.active)
  }

  private async setStatus(productId: string, status: ProductStatus): Promise<ProductDto> {
    await this.scope.lock()
    const product = await this.findProduct(productId)
    requireKind(this.centres.modules(), product.kind)
    if (product.status === status) return this.mapper.mapProductToDto(product)
    if (status === ProductStatus.active) {
      await this.assertReferences(product)
      await this.liveActivities(product.items.map((item) => item.activityId))
    }
    await this.txHost.tx.product.update({
      where: this.whereId(product.id),
      data: { status, updatedBy: this.scope.updatedBy() },
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'Product',
      entityId: product.id,
      oldValues: { status: product.status },
      newValues: { status },
    })
    return this.mapper.mapProductToDto(await this.findProduct(product.id))
  }

  private assertVatRate(kind: ProductKind, vatRateBp: number): void {
    if (kind === ProductKind.gift_voucher || isVatRateOf(this.scope.currency(), vatRateBp)) return
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      ErrorCodeEnum.INVALID_VAT_RATE,
      'The VAT rate must be one of the rates of the centre currency.',
    )
  }

  private assertNotPast(validUntil: Date | null): void {
    const centre = this.centres.get()
    if (!centre) throw new Error('A product route needs a resolved centre (CentreScope required).')
    if (validUntil !== null && toLocalDate(validUntil) < todayIn(centre.timezone)) {
      throw productInvalid('A product’s end date must be today or later.')
    }
  }

  /** What a membership names: unknown or foreign → 404 (XC-3), a group of another way in → 400, archived → 409. */
  private async assertReferences({
    grantsGroupId,
    freeTimeActivityId,
  }: Pick<Product, 'grantsGroupId' | 'freeTimeActivityId'>): Promise<void> {
    if (grantsGroupId !== null) {
      const group = await this.txHost.tx.customerGroup.findUniqueOrThrow({
        where: { centreId_id: { centreId: this.scope.centreId(), id: grantsGroupId } },
        select: { joinRule: true, archivedAt: true },
      })
      if (group.joinRule !== GroupJoinRule.membership) {
        throw productInvalid('A membership grants a group whose way in is a membership.')
      }
      if (group.archivedAt !== null) throw archived('An archived customer group cannot be granted.')
    }
    if (freeTimeActivityId !== null) await this.liveActivities([freeTimeActivityId])
  }

  /** The named activities; unknown or foreign → 404 (XC-3), archived → 409 CATALOGUE_ITEM_ARCHIVED. */
  private async liveActivities(activityIds: string[]): Promise<{ id: string; minMinutes: number }[]> {
    const activities = await this.txHost.tx.activity.findMany({
      where: { id: { in: activityIds } },
      select: { id: true, minMinutes: true, archivedAt: true },
    })
    if (activities.length !== new Set(activityIds).size) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'The activity was not found.')
    }
    if (activities.some((activity) => activity.archivedAt !== null)) {
      throw archived('An archived activity cannot be part of a product.')
    }
    return activities
  }

  private async itemRows(inputs: ProductItemInputDto[]): Promise<ItemRow[]> {
    const activities = await this.liveActivities(inputs.map((item) => item.activityId))
    const usesOf = new Map(inputs.map(({ activityId, uses }) => [activityId.toLowerCase(), uses]))
    return activities.map(({ id, minMinutes }) => ({
      activityId: id,
      uses: usesOf.get(id) ?? 0,
      minutesPerUse: minMinutes,
    }))
  }

  private async findEditable(productId: string): Promise<ProductWithItems> {
    const product = await this.findProduct(productId)
    requireKind(this.centres.modules(), product.kind)
    if (product.status === ProductStatus.archived) {
      throw archived('An archived product cannot be changed. Restore it first.')
    }
    return product
  }

  /** Another centre's or an unknown id → 404 (XC-3). */
  private findProduct(productId: string): Promise<ProductWithItems> {
    return this.txHost.tx.product.findUniqueOrThrow({ where: this.whereId(productId), include: WITH_ITEMS })
  }

  private whereId(productId: string): Prisma.ProductWhereUniqueInput {
    return { centreId_id: { centreId: this.scope.centreId(), id: productId } }
  }
}
