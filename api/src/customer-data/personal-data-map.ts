/** What happens to a table's rows when a profile is erased (customer-data-gdpr design §2.1). */
type ErasureTreatment =
  /** The row stays, with its personal columns cleared or overwritten. */
  | 'anonymised'
  /** The row goes, soft-deleted rows included. */
  | 'deleted'
  /** The row stays as it is: it identifies nobody once the profile is anonymised. */
  | 'kept'
  /** The row and its bytes go unless retained by law; the sweep removes retained ones later. */
  | 'deleted_unless_retained'
  /** Not linked to a profile, out of an erasure's reach (design §2.1, an open question). */
  | 'unreachable'

interface PersonalDataTable {
  table: string
  /** Part of the customer's copy. */
  inCopy: boolean
  erasure: ErasureTreatment
}

/**
 * Design §2.1: every table that holds a person's data or points at a person. Plain data, no imports. The catalog spec
 * (`test/customer-data/personal-data-map.e2e-spec.ts`) fails on a referencing table missing here, so a later card cannot
 * forget its table.
 */
export const PERSONAL_DATA_MAP: readonly PersonalDataTable[] = [
  { table: 'customer_profile', inCopy: true, erasure: 'anonymised' },
  { table: 'customer_person', inCopy: true, erasure: 'anonymised' },
  { table: 'customer_note', inCopy: true, erasure: 'deleted' },
  { table: 'pricing_group_membership', inCopy: true, erasure: 'deleted' },
  { table: 'customer_consent', inCopy: true, erasure: 'kept' },
  { table: 'customer_duplicate_dismissal', inCopy: false, erasure: 'deleted' },
  { table: 'booking', inCopy: true, erasure: 'kept' },
  { table: 'booking_participant', inCopy: true, erasure: 'kept' },
  { table: 'booking_event', inCopy: true, erasure: 'kept' },
  { table: 'booking_watch', inCopy: true, erasure: 'deleted' },
  { table: 'checkin_attendance', inCopy: true, erasure: 'kept' },
  { table: 'benefit_card_use', inCopy: true, erasure: 'kept' },
  { table: 'sales_order', inCopy: true, erasure: 'kept' },
  { table: 'sales_order_line', inCopy: true, erasure: 'kept' },
  { table: 'sales_order_due_part', inCopy: true, erasure: 'kept' },
  { table: 'notification_outbox', inCopy: true, erasure: 'kept' },
  // Payments design §7.4: money stays, and identifies nobody once the profile is anonymised.
  { table: 'payment', inCopy: true, erasure: 'kept' },
  { table: 'payment_part', inCopy: false, erasure: 'kept' },
  { table: 'payment_refund', inCopy: true, erasure: 'anonymised' },
  { table: 'payment_gateway_event', inCopy: false, erasure: 'kept' },
  // The row stays with its number and amounts; the PDF goes unless retained (design §2.13).
  { table: 'billing_document', inCopy: true, erasure: 'deleted_unless_retained' },
  { table: 'ledger_account', inCopy: true, erasure: 'kept' },
  { table: 'ledger_entry', inCopy: true, erasure: 'kept' },
  { table: 'ledger_transaction', inCopy: false, erasure: 'kept' },
  { table: 'document', inCopy: true, erasure: 'deleted_unless_retained' },
  // Passes design §9.1: holdings are kept and identify nobody once the holder is anonymised. A voucher stays valid, because
  // someone else may hold it, and loses only its purchaser. Failed attempts are pruned within the hour.
  { table: 'product_pass', inCopy: true, erasure: 'kept' },
  { table: 'product_pass_allowance', inCopy: true, erasure: 'kept' },
  { table: 'product_pass_use', inCopy: true, erasure: 'kept' },
  { table: 'product_membership', inCopy: true, erasure: 'kept' },
  { table: 'product_gift_voucher', inCopy: true, erasure: 'anonymised' },
  { table: 'product_discount_code_redemption', inCopy: true, erasure: 'kept' },
  { table: 'product_code_attempt', inCopy: false, erasure: 'deleted' },
  { table: 'audit_personal_data_access', inCopy: true, erasure: 'kept' },
  { table: 'audit_log_entry', inCopy: false, erasure: 'kept' },
  { table: 'identity_user_account', inCopy: true, erasure: 'anonymised' },
  { table: 'centre_support_grant', inCopy: false, erasure: 'unreachable' },
  // A staff member's own row, not a customer's: a deactivated one keeps the stripped account as an anchor (design §2.4).
  { table: 'identity_staff_member', inCopy: false, erasure: 'kept' },
  // Data migration design §10.3. The erasure step and the copy's sections land with the plan's task I12, which turns
  // `inCopy` on; no import can write these rows before it. Staging is not in `public`, so it has no row here.
  { table: 'import_external_ref', inCopy: false, erasure: 'deleted' },
  { table: 'imported_payment', inCopy: false, erasure: 'anonymised' },
  // Names the support grantee who ran the batch, never a customer.
  { table: 'import_batch', inCopy: false, erasure: 'kept' },
]
