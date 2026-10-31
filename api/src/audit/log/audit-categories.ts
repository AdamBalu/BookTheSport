import type { AuditedEntity } from '../audit.service'
import { AuditCategoryEnum } from './audit-log.enum'

const { CUSTOMERS, MONEY, SETTINGS } = AuditCategoryEnum

/**
 * Design §3.3: exhaustive, so a new audited entity does not compile without a category. `Centre`, `CentreSnapshot` and
 * `CentreRestore` are platform entries with a null centre that never reach the screen; they are listed for exhaustiveness.
 */
export const AUDIT_CATEGORIES: Record<AuditedEntity, AuditCategoryEnum> = {
  CustomerProfile: CUSTOMERS,
  CustomerGroupMembership: CUSTOMERS,
  CustomerNote: CUSTOMERS,
  CustomerDuplicateDismissal: CUSTOMERS,
  CustomerExport: CUSTOMERS,
  CustomerErasure: CUSTOMERS,
  Activity: SETTINGS,
  Resource: SETTINGS,
  AddOn: SETTINGS,
  OpeningSchedule: SETTINGS,
  OpeningException: SETTINGS,
  ResourceClosure: SETTINGS,
  CustomerGroup: SETTINGS,
  PriceList: SETTINGS,
  CentreSettings: SETTINGS,
  CancellationPolicy: SETTINGS,
  CentreSite: SETTINGS,
  CentrePhoto: SETTINGS,
  SupportGrant: SETTINGS,
  CheckInKiosk: SETTINGS,
  BenefitProvider: SETTINGS,
  BenefitCoverage: SETTINGS,
  StaffMember: SETTINGS,
  AuditLogExport: SETTINGS,
  Centre: SETTINGS,
  CentreSnapshot: SETTINGS,
  CentreRestore: SETTINGS,
  CentreCompany: SETTINGS,
  NumberSeries: SETTINGS,
  PaymentGatewayAccount: SETTINGS,
  CreditSettings: SETTINGS,
  Payment: MONEY,
  Refund: MONEY,
  BillingDocument: MONEY,
  DuePartWriteOff: MONEY,
  CreditExpiryRestore: MONEY,
  Product: SETTINGS,
  DiscountCode: SETTINGS,
  ProductSale: MONEY,
  Pass: MONEY,
  GiftVoucher: MONEY,
  Membership: MONEY,
  ImportBatch: SETTINGS,
}

/** The entity types of one category, for the query's filter. */
export const entityTypesOf = (category: AuditCategoryEnum): string[] =>
  Object.entries(AUDIT_CATEGORIES)
    .filter(([, value]) => value === category)
    .map(([entity]) => entity)
