import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, Prisma } from '../../generated/prisma'
import { ActorContextStore } from '../auth/authorization/actor-context.store'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { CentreContextStore } from '../tenancy/centre-context.store'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** A tenant or a platform transaction: an entry is written in the same transaction as its change. */
type AuditTx = Pick<TenantTx, 'auditLogEntry'>

/** The audited entities; each new one is added here with its card. */
export type AuditedEntity =
  | 'CentreSite'
  | 'CentrePhoto'
  | 'Centre'
  | 'CentreSnapshot'
  | 'CentreRestore'
  | 'Activity'
  | 'Resource'
  | 'AddOn'
  | 'OpeningSchedule'
  | 'OpeningException'
  | 'ResourceClosure'
  | 'CustomerGroup'
  | 'PriceList'
  | 'CentreSettings'
  | 'CancellationPolicy'
  // customers (design §6.3, ADR draft E): ids, dates, enums, booleans and field names only, never personal values.
  | 'CustomerProfile'
  | 'CustomerGroupMembership'
  | 'CustomerNote'
  | 'SupportGrant'
  // check-in (design §5.5): who paired and when it was revoked, never the token or its hash.
  | 'CheckInKiosk'
  // benefit-cards (design §5.1): provider fields and minutes per card, no personal data.
  | 'BenefitProvider'
  | 'BenefitCoverage'
  // centre administration (design §2.3, §5.2): roles, permissions and ids only, never a name or an e-mail.
  | 'StaffMember'
  | 'CustomerDuplicateDismissal'
  // customer-data-gdpr (design §6): ids, enums and counts only, never personal values.
  | 'CustomerErasure'
  | 'CustomerExport'
  // the audit log's own copy (design §2.2): the filter and the row count, no names.
  | 'AuditLogExport'
  // payments (design §6): the centre's own company details, its document numbers and its gateway account (mask and
  // mode only, never the secret).
  | 'CentreCompany'
  | 'NumberSeries'
  | 'PaymentGatewayAccount'
  // credit (design §7): the centre's rules, and a restore's amount only.
  | 'CreditSettings'
  | 'CreditExpiryRestore'
  // payments (design §6): money, as ids, amounts and codes: a desk payment's tender and sum, an invoice's number with no
  // buyer, a written-off debt's reason with no note.
  | 'Payment'
  | 'Refund'
  | 'BillingDocument'
  | 'DuePartWriteOff'
  // passes (design §10): a product's fields, old and new; a code's ids, validity, limits and last 4, never the code.
  | 'Product'
  | 'DiscountCode'
  // a sale at the desk (product, kind, price, order) and what moved on a pass (ids, uses, reason), never a code or a name.
  | 'ProductSale'
  | 'Pass'
  // a void (design §10): the voucher's id, last 4 and amount; the membership's id and amount.
  | 'GiftVoucher'
  | 'Membership'
  // data migration (design §10.3): per batch and step, counts only, never a row of a source.
  | 'ImportBatch'

type AuditValues = Record<string, unknown>

interface AuditChange {
  entityType: AuditedEntity
  entityId: string
  /** null: the entity was created. */
  oldValues: AuditValues | null
  /** null: the entity was deleted. */
  newValues: AuditValues | null
  /**
   * Ids a reader filters by (the log's customer filter, design §2.2): stored on each side that has values, even though
   * they did not change. They alone never make an entry.
   */
  anchors?: AuditValues
}

/** JSON-safe: dates as ISO strings, bigints as strings, `undefined` as null. */
const toJsonValue = (value: unknown): Prisma.InputJsonValue | null => {
  if (value === undefined || value === null) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'bigint') return value.toString()
  return value
}

const toJsonObject = (values: AuditValues): Record<string, Prisma.InputJsonValue | null> =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, toJsonValue(value)]))

const nullable = (values: Record<string, Prisma.InputJsonValue | null> | null) => values ?? Prisma.DbNull

/**
 * XC-26 / ADR-0006 (ADR-0028 draft): one append-only `AuditLogEntry` per configuration change, written in the same
 * transaction as the change. An update keeps only the fields whose value changed; an update that changes nothing writes
 * no entry.
 */
@Injectable()
export class AuditService {
  constructor(
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
  ) {}

  async record(tx: TenantTx, change: AuditChange): Promise<void> {
    const centre = this.centres.get()
    const { staff } = this.actors.get()
    // Fail closed: only staff of the resolved centre change its configuration here.
    if (!centre || !staff) throw new Error('An audited change needs a resolved centre and a staff actor.')
    await this.write(tx, change, {
      centreId: centre.id,
      actorAccountId: staff.userAccountId,
      actorKind: ActorKind.staff,
    })
  }

  /**
   * A platform admin's change (design §7): no centre (`centreId` null, also for a change of one centre's row), actor
   * kind `platform_admin`, in the platform step's own transaction. The actor is `PlatformActor.accountId()`.
   */
  async recordPlatform(tx: AuditTx, change: AuditChange, actorAccountId: string): Promise<void> {
    const { platformAdmin } = this.actors.get()
    // Fail closed: only a route guarded by Access.platformAdmin() sets this.
    if (!platformAdmin) throw new Error('A platform audit entry needs a platform admin actor.')
    await this.write(tx, change, { centreId: null, actorAccountId, actorKind: ActorKind.platform_admin })
  }

  /**
   * A platform change no person made (trial design §1.3: the anonymous trial's provisioning job): no centre, no actor
   * account, actor kind `system`, in the platform step's own transaction. Never a stand-in for a platform admin.
   */
  async recordSystem(tx: AuditTx, change: AuditChange): Promise<void> {
    await this.write(tx, change, { centreId: null, actorAccountId: null, actorKind: ActorKind.system })
  }

  /**
   * An entry of one centre with no staff actor of that centre: the platform's first admin invitation (design §2.3), so
   * the centre sees who created its admin. In the caller's tenant transaction.
   */
  async recordAs(
    tx: AuditTx,
    centreId: string,
    change: AuditChange,
    actorKind: ActorKind,
    actorAccountId: string | null = null,
  ): Promise<void> {
    // Fail closed, as `recordPlatform`.
    if (actorKind === ActorKind.platform_admin && !this.actors.find()?.platformAdmin)
      throw new Error('A platform audit entry needs a platform admin actor.')
    await this.write(tx, change, { centreId, actorAccountId, actorKind })
  }

  private async write(
    tx: AuditTx,
    change: AuditChange,
    actor: { centreId: string | null; actorAccountId: string | null; actorKind: ActorKind },
  ): Promise<void> {
    let oldValues = change.oldValues ? toJsonObject(change.oldValues) : null
    let newValues = change.newValues ? toJsonObject(change.newValues) : null
    if (oldValues && newValues) {
      const before = oldValues
      const after = newValues
      const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
        (key) => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null),
      )
      if (changed.length === 0) return
      oldValues = Object.fromEntries(changed.map((key) => [key, before[key] ?? null]))
      newValues = Object.fromEntries(changed.map((key) => [key, after[key] ?? null]))
    }
    const anchors = change.anchors ? toJsonObject(change.anchors) : {}
    if (oldValues) oldValues = { ...oldValues, ...anchors }
    if (newValues) newValues = { ...newValues, ...anchors }
    await tx.auditLogEntry.create({
      data: {
        ...actor,
        entityType: change.entityType,
        entityId: change.entityId,
        oldValues: nullable(oldValues),
        newValues: nullable(newValues),
      },
    })
  }
}
