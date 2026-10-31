/** What the import does with a table (data-migration design §14). */
type ImportTreatment =
  /** A canonical file loads it. */
  | 'importable'
  /** Rows come to exist, but no source's file holds them: the tool or a service writes them. */
  | 'derived'
  /** Never loaded from a source, for the stated reason. */
  | 'excluded'

interface ImportCoverageRow {
  /** The `@@map` name. */
  table: string
  treatment: ImportTreatment
  /** The canonical file, without its extension; where several feed a table, the first of §14. Required when importable. */
  file: string | null
  /** The other files that feed this table, so every format file has a row. */
  alsoFiles: readonly string[]
  /** Required when excluded or derived. */
  reason: string | null
  /** The card whose migration creates this table. That card removes `until` when it does, and the spec fails until then. */
  until: string | null
}

const DATA_MIGRATION = 'data-migration'
const PASSES = 'passes-memberships-vouchers'
const LEDGER_ALSO = ['debts', 'gift_vouchers', 'bookings']

const importable = (
  table: string,
  file: string,
  until: string | null = null,
  alsoFiles: readonly string[] = [],
): ImportCoverageRow => ({
  table,
  treatment: 'importable',
  file,
  alsoFiles,
  reason: null,
  until,
})

const derived = (table: string, reason: string, until: string | null = null): ImportCoverageRow => ({
  table,
  treatment: 'derived',
  file: null,
  alsoFiles: [],
  reason,
  until,
})

const excluded = (table: string, reason: string, until: string | null = null): ImportCoverageRow => ({
  table,
  treatment: 'excluded',
  file: null,
  alsoFiles: [],
  reason,
  until,
})

/**
 * Every table of the public schema has a decision (XC-27, data-migration design §14). The coverage spec reads the catalog
 * and fails on a table that is not listed, so a new table cannot escape the import.
 */
export const IMPORT_COVERAGE: readonly ImportCoverageRow[] = [
  // Importable: people
  importable('customer_profile', 'customers'),
  importable('customer_person', 'customers', null, ['persons']),
  importable('customer_consent', 'consents'),
  importable('customer_note', 'customer_notes'),
  importable('pricing_customer_group', 'customer_groups'),
  importable('pricing_group_membership', 'group_memberships'),

  // Importable: configuration
  importable('catalogue_activity', 'activities'),
  importable('catalogue_resource', 'resources'),
  importable('catalogue_resource_activity', 'resources'),
  importable('catalogue_add_on', 'add_ons'),
  importable('catalogue_opening_schedule', 'opening_hours'),
  importable('catalogue_opening_hours', 'opening_hours'),
  importable('catalogue_opening_exception', 'opening_exceptions'),
  importable('catalogue_resource_closure', 'closures'),
  importable('pricing_price_list', 'price_lists'),
  importable('pricing_price_row', 'price_lists'),
  importable('pricing_price_cell', 'price_lists'),
  importable('pricing_surcharge', 'price_lists'),
  importable('centre_settings', 'centre_settings'),
  importable('centre_company', 'company'),
  importable('billing_number_series', 'number_series'),

  // Importable: bookings and what they are made of
  importable('booking', 'bookings'),
  importable('sales_order', 'bookings', null, ['debts']),
  importable('sales_order_line', 'bookings', null, ['debts']),
  importable('sales_order_due_part', 'bookings', null, ['debts', 'due_parts']),
  importable('booking_participant', 'bookings', null, ['booking_participants']),
  importable('booking_event', 'bookings'),
  importable('checkin_attendance', 'visits'),
  importable('benefit_provider', 'benefit_providers'),
  importable('benefit_coverage', 'benefit_providers'),
  importable('benefit_card_use', 'bookings'),

  // Importable: money, opening positions only and by posting
  importable('ledger_account', 'credit_balances', null, LEDGER_ALSO),
  importable('ledger_transaction', 'credit_balances', null, LEDGER_ALSO),
  importable('ledger_entry', 'credit_balances', null, LEDGER_ALSO),
  importable('billing_document', 'billing_documents'),
  importable('document', 'billing_documents'),
  importable('imported_payment', 'past_payments', DATA_MIGRATION),

  // Importable: the passes card
  importable('product', 'products', PASSES),
  importable('product_pass_item', 'products', PASSES),
  importable('product_pass', 'passes', PASSES),
  importable('product_pass_allowance', 'passes', PASSES),
  importable('product_pass_use', 'passes', PASSES),
  importable('product_membership', 'memberships', PASSES),
  importable('product_gift_voucher', 'gift_vouchers', PASSES),
  importable('pricing_discount_rule', 'discount_codes', PASSES),
  importable('product_discount_code', 'discount_codes', PASSES),

  // Derived
  derived('import_source', "The tool's own.", DATA_MIGRATION),
  derived('import_batch', "The tool's own.", DATA_MIGRATION),
  derived('import_external_ref', "The tool's own.", DATA_MIGRATION),
  derived('import_tombstone', "The tool's own.", DATA_MIGRATION),
  derived('audit_log_entry', 'Written per batch and step, counts only; audit history is not imported.'),
  derived('platform_centre_snapshot', 'Written by the snapshot services.'),
  derived('platform_centre_restore', 'Written by the snapshot services.'),

  // Excluded
  excluded('centre', 'Created by PLT-1 before the first run; the batch is scoped to it.'),
  excluded('centre_site', "The look and public details are the centre's own, entered with live preview."),
  excluded('centre_photo', 'Re-encoded images do not belong in a bulk path.'),
  excluded('identity_user_account', 'Passwords cannot move; created by sign-up (XC-27, ADR-0008).'),
  excluded('identity_staff_member', 'Invited fresh with two factors (AUTH-4, XC-15).'),
  excluded('customer_duplicate_dismissal', 'A staff decision about our rows.'),
  excluded('audit_personal_data_access', "Our access log; a source's views are not our log."),
  excluded('centre_support_grant', 'Ours, approved by the centre.'),
  excluded(
    'booking_cancellation_policy',
    'Set by the admin; the importer writes one archived no-tier version for history.',
  ),
  excluded('booking_cancellation_tier', 'Set by the admin; the archived version the importer writes has no tiers.'),
  excluded('booking_watch', 'Transient, dead once the day passes.'),
  excluded('checkin_kiosk', 'Paired per device, holds a token hash.'),
  excluded('notification_outbox', 'Nobody gets an e-mail because of the move.'),
  excluded('payment', 'Live money only; the past goes to imported_payment.'),
  excluded('payment_part', 'Live money only; the past goes to imported_payment.'),
  excluded('payment_refund', 'Live money only; the past goes to imported_payment.'),
  excluded('payment_gateway_account', 'Credentials are never imported; the centre connects its own.'),
  excluded('payment_gateway_event', "The gateway's own record of live payments."),
  excluded(
    'product_discount_code_redemption',
    'History of a code; the code loads with its remaining uses reduced by what was used.',
    PASSES,
  ),
  excluded('product_code_attempt', 'Pruned brute-force counter.', PASSES),
]
