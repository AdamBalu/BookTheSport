import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma, ProductKind, ProductStatus } from '../../../generated/prisma'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { assertMayRefund } from '../../auth/authorization/staff-permissions'
import { fromLocalDate, LocalDate, todayIn, toLocalDate } from '../../catalogue/availability/local-time'
import { CompanyService } from '../../centre/company/company.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { mergedProfileIds } from '../../customer/merged-profiles'
import { ownProfileId } from '../../customer/own-profile'
import { GroupMembershipsService } from '../../pricing/customer-groups/group-memberships.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { membershipDates } from '../memberships/membership-dates'
import {
  assertStartChoice,
  isOnSale,
  kindsOn,
  notOnSale,
  requireKind,
  SOLD_PRODUCT,
  SoldProduct,
  startChoiceOf,
  StartChooser,
  validUntilOf,
} from '../sales/sold-product'
import { voucherCodeLast4 } from '../vouchers/voucher-code'
import {
  HoldingMembershipDto,
  HoldingPassDto,
  HoldingsDto,
  HoldingVoucherDto,
  ImportedVoucherDto,
  ImportedVouchersQuery,
  ProductDatesDto,
  ShopProductDto,
} from './holdings.dto'
import { HELD_MEMBERSHIP, HELD_PASS, HELD_VOUCHER, HoldingsMapper } from './holdings.mapper'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** Where a product is sold, which is where the caller stands. */
type SaleChannel = Extract<keyof Prisma.ProductWhereInput, 'soldOnline' | 'soldAtDesk'>

const CATALOGUE_ORDER: Prisma.ProductOrderByWithRelationInput[] = [{ createdAt: 'asc' }, { id: 'asc' }]

/**
 * What a customer holds and what they can buy (PAS-3, passes design §7). Reads only, in the request's tenant transaction.
 * "Is this mine?" (XC-3): `/me/*` is always the caller's own profile and the ones merged into it.
 */
@Injectable()
export class HoldingsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly ledger: LedgerService,
    private readonly groups: GroupMembershipsService,
    private readonly company: CompanyService,
    private readonly mapper: HoldingsMapper,
  ) {}

  /** `GET /me/holdings`. */
  async getMine(): Promise<HoldingsDto> {
    return this.holdingsOf(await this.requireOwnProfile(), 'soldOnline')
  }

  /** `GET /reception/customers/:customerId/holdings`: part of the card's logged view, so it logs nothing of its own. */
  async getOfCustomer(customerId: string): Promise<HoldingsDto> {
    const profile = await this.txHost.tx.customerProfile.findUniqueOrThrow({
      where: { id: customerId },
      select: { mergedIntoId: true },
    })
    if (profile.mergedIntoId !== null)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CUSTOMER_MERGED,
        'This customer was merged into another profile.',
        [profile.mergedIntoId],
      )
    return this.holdingsOf(customerId, 'soldAtDesk')
  }

  /**
   * `GET /reception/vouchers/imported`: the old system's vouchers still holding value, the ones with no end first, because
   * those keep Poukazy on for ever. Who may void them may read them.
   */
  async getImportedVouchers(query: ImportedVouchersQuery): Promise<{ data: ImportedVoucherDto[]; total: number }> {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('This list needs a staff actor (Access.staff).')
    assertMayRefund(staff)
    const tx = this.txHost.tx
    const last4 = query.last4 === undefined ? null : voucherCodeLast4(query.last4)
    const rows = await tx.$queryRaw<{ id: string; remainingMinor: number; total: number }[]>`
      SELECT id, remaining_minor AS "remainingMinor", COUNT(*) OVER ()::int AS total FROM (
        SELECT v.id, v.valid_until, (0 - SUM(e.amount_minor))::int AS remaining_minor FROM product_gift_voucher v
          JOIN ledger_account a ON a.centre_id = v.centre_id AND a.gift_voucher_id = v.id
          JOIN ledger_entry e ON e.centre_id = a.centre_id AND e.account_id = a.id
        WHERE v.centre_id = app_current_centre_id() AND v.deleted_at IS NULL AND v.voided_at IS NULL
          AND v.order_line_id IS NULL AND (${last4}::text IS NULL OR v.code_last4 = ${last4}::text)
        GROUP BY v.id
        HAVING SUM(e.amount_minor) < 0
      ) AS held
      ORDER BY valid_until ASC NULLS FIRST, id ASC
      LIMIT ${query.pageSize} OFFSET ${query.pageNumber * query.pageSize}`
    const vouchers = await tx.giftVoucher.findMany({
      where: { id: { in: rows.map(({ id }) => id) } },
      include: HELD_VOUCHER,
    })
    const byId = new Map(vouchers.map((voucher) => [voucher.id, voucher]))
    return {
      data: rows.flatMap(({ id, remainingMinor }) => {
        const voucher = byId.get(id)
        return voucher ? [this.mapper.mapImportedVoucherToDto(voucher, remainingMinor)] : []
      }),
      total: rows[0]?.total ?? 0,
    }
  }

  /** One pass as the card shows it, after a write on it. */
  async getPass(passId: string): Promise<HoldingPassDto> {
    const pass = await this.txHost.tx.pass.findUniqueOrThrow({ where: { id: passId }, include: HELD_PASS })
    return this.mapper.mapPassToDto(pass, {
      today: this.today(),
      tz: this.timezone(),
      passBalances: await this.ledger.passBalances(this.txHost.tx, [passId]),
      reservationsOn: this.centres.modules().reservations,
    })
  }

  /** What a sale's order delivered: one of the three (`ProductSaleDto`). The answer offers no renewal. */
  async ofOrder(orderId: string): Promise<{
    pass: HoldingPassDto | null
    membership: HoldingMembershipDto | null
    voucher: HoldingVoucherDto | null
  }> {
    const tx = this.txHost.tx
    const where = { orderLine: { orderId } }
    const clock = { today: this.today(), tz: this.timezone() }
    const pass = await tx.pass.findFirst({ where, include: HELD_PASS })
    const membership = await tx.membership.findFirst({ where, include: HELD_MEMBERSHIP })
    const voucher = await tx.giftVoucher.findFirst({ where, include: HELD_VOUCHER })
    return {
      pass:
        pass &&
        this.mapper.mapPassToDto(pass, {
          ...clock,
          passBalances: await this.ledger.passBalances(tx, [pass.id]),
          reservationsOn: this.centres.modules().reservations,
        }),
      membership: membership && this.mapper.mapMembershipToDto(membership, clock),
      voucher:
        voucher &&
        this.mapper.mapVoucherToDto(voucher, {
          ...clock,
          balances: await this.ledger.voucherBalances(tx, [voucher.id]),
        }),
    }
  }

  /**
   * What a customer can buy online, with a membership's dates if bought today. Nothing while the company gate would refuse
   * the sale. How it can be paid is the caller's question (`GET /me/products`, in `src/payments/products`).
   */
  async getShop(profileId: string): Promise<ShopProductDto[]> {
    const tx = this.txHost.tx
    if (!(await this.company.isComplete(tx))) return []
    const today = this.today()
    const profileIds = [profileId, ...(await mergedProfileIds(tx, profileId))]
    const memberships = await tx.membership.findMany({
      where: { customerProfileId: { in: profileIds }, voidedAt: null, endsOn: { gte: fromLocalDate(today) } },
      orderBy: { endsOn: 'desc' },
      select: { id: true, product: { select: { grantsGroupId: true } } },
    })
    const answers: ShopProductDto[] = []
    for (const product of await this.onSale('soldOnline', today)) {
      const groupId = product.grantsGroupId
      answers.push(
        this.mapper.mapShopProductToDto(product, {
          renewsMembershipId:
            groupId === null ? null : (memberships.find((row) => row.product.grantsGroupId === groupId)?.id ?? null),
          dates: await this.datesIfBought(tx, product, profileId, today),
          startChoice: startChoiceOf(product, today, 'customer'),
        }),
      )
    }
    return answers
  }

  /** `GET /reception/products`: what the desk sells. It names no customer yet, so a membership reads as from today. */
  async getDeskShop(): Promise<ShopProductDto[]> {
    const today = this.today()
    const products = await this.onSale('soldAtDesk', today)
    const dates = (product: SoldProduct) =>
      product.periodMonths === null ? null : membershipDates(today, null, product.periodMonths)
    return products.map((product) =>
      this.mapper.mapShopProductToDto(product, {
        renewsMembershipId: null,
        dates: dates(product),
        startChoice: startChoiceOf(product, today, 'staff'),
      }),
    )
  }

  /**
   * `GET /site/public/products`: what a guest can see on sale, passes, then memberships, then vouchers (the kind's declared
   * order). Sold at the desk, or online where the centre takes online payments: what only the web sells, with Online
   * platby off, no one can buy, and "Koupíte na recepci" would be untrue of it.
   */
  async getOnSaleToGuests(): Promise<SoldProduct[]> {
    const online = this.centres.modules().onlinePayments ? [{ soldOnline: true }] : []
    return this.live({ OR: [{ soldAtDesk: true }, ...online] }, [{ kind: 'asc' }, ...CATALOGUE_ORDER], this.today())
  }

  /** `GET /me/products/:productId/dates`: what a start on this day gives the caller, refused as the sale would refuse it. */
  async getMyDates(productId: string, validFrom: LocalDate): Promise<ProductDatesDto> {
    return this.datesFrom(productId, await this.requireOwnProfile(), validFrom, 'soldOnline', 'customer')
  }

  /** `GET /reception/products/:productId/dates`: the same for the customer on the card. */
  getDeskDates(productId: string, customerId: string, validFrom: LocalDate): Promise<ProductDatesDto> {
    return this.datesFrom(productId, customerId, validFrom, 'soldAtDesk', 'staff')
  }

  private async datesFrom(
    productId: string,
    profileId: string,
    validFrom: LocalDate,
    channel: SaleChannel,
    chooser: StartChooser,
  ): Promise<ProductDatesDto> {
    const tx = this.txHost.tx
    const product = await tx.product.findUniqueOrThrow({ where: { id: productId }, include: SOLD_PRODUCT })
    requireKind(this.centres.modules(), product.kind)
    const today = this.today()
    if (!product[channel] || !isOnSale(product, today)) throw notOnSale()
    assertStartChoice(product, validFrom, today, chooser)
    if (product.grantsGroupId === null || product.periodMonths === null) {
      const endsOn = validUntilOf(product, validFrom)
      return { startsOn: validFrom, endsOn: endsOn === null ? null : toLocalDate(endsOn), laterThanChosen: false }
    }
    const latestEnd = await this.groups.latestEndOf(tx, profileId, product.grantsGroupId)
    const { startsOn, endsOn } = membershipDates(validFrom, latestEnd, product.periodMonths)
    return { startsOn, endsOn, laterThanChosen: startsOn !== validFrom }
  }

  /**
   * What the customer's memberships add to the horizon (MEM-1): those not voided and not over, with a horizon of their
   * own, each for courts played inside it, started or not. `withinHorizon` takes it from here.
   */
  async membershipHorizons(
    tx: TenantTx,
    profileId: string,
    today: LocalDate,
  ): Promise<{ horizonDays: number; startsOn: LocalDate; endsOn: LocalDate }[]> {
    const rows = await tx.membership.findMany({
      where: {
        customerProfileId: { in: [profileId, ...(await mergedProfileIds(tx, profileId))] },
        voidedAt: null,
        endsOn: { gte: fromLocalDate(today) },
      },
      select: { horizonDays: true, startsOn: true, endsOn: true },
    })
    return rows.flatMap(({ horizonDays, startsOn, endsOn }) =>
      horizonDays === null ? [] : [{ horizonDays, startsOn: toLocalDate(startsOn), endsOn: toLocalDate(endsOn) }],
    )
  }

  private async holdingsOf(profileId: string, channel: SaleChannel): Promise<HoldingsDto> {
    const tx = this.txHost.tx
    const profileIds = [profileId, ...(await mergedProfileIds(tx, profileId))]
    const [passes, memberships, vouchers] = [
      await tx.pass.findMany({ where: { holderProfileId: { in: profileIds } }, include: HELD_PASS }),
      await tx.membership.findMany({ where: { customerProfileId: { in: profileIds } }, include: HELD_MEMBERSHIP }),
      await tx.giftVoucher.findMany({ where: { purchaserProfileId: { in: profileIds } }, include: HELD_VOUCHER }),
    ]
    const today = this.today()
    const onSale = new Set((await this.onSale(channel, today)).map((product) => product.id))
    return this.mapper.mapHoldingsToDto(
      { passes, memberships, vouchers },
      {
        today,
        tz: this.timezone(),
        balances: await this.ledger.voucherBalances(
          tx,
          vouchers.map((voucher) => voucher.id),
        ),
        passBalances: await this.ledger.passBalances(
          tx,
          passes.map((pass) => pass.id),
        ),
        renewable: (productId) => onSale.has(productId),
        reservationsOn: this.centres.modules().reservations,
      },
    )
  }

  /** The products a channel sells today, in catalogue order: only the kinds this centre has (§7.3). */
  private onSale(channel: SaleChannel, today: LocalDate): Promise<SoldProduct[]> {
    return this.live({ [channel]: true }, CATALOGUE_ORDER, today)
  }

  private async live(
    sold: Prisma.ProductWhereInput,
    orderBy: Prisma.ProductOrderByWithRelationInput[],
    today: LocalDate,
  ): Promise<SoldProduct[]> {
    const products = await this.txHost.tx.product.findMany({
      where: { ...sold, status: ProductStatus.active, kind: { in: kindsOn(this.centres.modules()) } },
      orderBy,
      include: SOLD_PRODUCT,
    })
    return products.filter((product) => isOnSale(product, today))
  }

  private async datesIfBought(
    tx: TenantTx,
    product: SoldProduct,
    profileId: string,
    today: LocalDate,
  ): Promise<{ startsOn: LocalDate; endsOn: LocalDate } | null> {
    if (product.kind !== ProductKind.membership || product.grantsGroupId === null || product.periodMonths === null)
      return null
    const latestEnd = await this.groups.latestEndOf(tx, profileId, product.grantsGroupId)
    return membershipDates(today, latestEnd, product.periodMonths)
  }

  /** The caller's profile here; none → 409 PROFILE_NOT_FOUND, which the web answers with onboarding. */
  async requireOwnProfile(): Promise<string> {
    const centre = this.centres.get()
    if (!centre) throw new Error('A holdings read needs a resolved centre (CentreScope required).')
    const profileId = await ownProfileId(this.txHost.tx, { subject: this.actors.get().subject, centreId: centre.id })
    if (profileId === null)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.PROFILE_NOT_FOUND,
        'You have no profile at this centre yet.',
      )
    return profileId
  }

  private today(): LocalDate {
    return todayIn(this.timezone())
  }

  private timezone(): string {
    const centre = this.centres.get()
    if (!centre) throw new Error('A holdings read needs a resolved centre (CentreScope required).')
    return centre.timezone
  }
}
