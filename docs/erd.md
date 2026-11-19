# Data model — BookTheSport

Approved: 2026-10-29 (initial data model, /generate-erd)
Last updated: 2026-11-19 — self-service-trial (Centre.kind and trialExpiresAt, UserAccount.trialCentreId, TrialSignup, CentreKind, TrialStatus, PaymentProvider.trial_simulator, NotificationOutcome.suppressed, Choice 133)

Entities are the Prisma models of `api/prisma/schema.prisma`. The audit block
(`createdAt` / `updatedAt` / `deletedAt`, plus `updatedBy` where user-attributed)
is present on every model and omitted from every entity below by convention.

Diagram conventions: the model is split into six self-contained diagrams, one per module group. A foreign key that points into another diagram appears only as an attribute; the one exception is diagram 6 (Import), which draws its links to `CustomerProfile` and `Document` so the import flow reads in one picture. **Every tenant-scoped entity carries `centreId FK` → `Centre`** (many-to-one, through a composite tenant key; see Choice 10). Those many-to-one lines to `Centre` are drawn only in diagram 1. Money is `int …Minor` (minor units, NFR-9). Instants are `timestamptz`; `date` and `time` columns are in the centre's local time (NFR-8). VAT rates are `int …Bp` (basis points, so 2100 = 21 %).

### 1. Centres, identity, customers, audit, notifications

```mermaid
erDiagram
  Centre ||--|| CentreSite : "is presented by"
  Centre ||--|| CentreSettings : "is configured by"
  Centre ||--o| CentreCompany : "invoices as"
  Centre ||--o{ CentrePhoto : shows
  Centre ||--o{ StaffMember : employs
  Centre ||--o{ CustomerProfile : keeps
  Centre ||--o{ SupportGrant : grants
  UserAccount ||--o{ StaffMember : "works as"
  UserAccount |o--o{ CustomerProfile : "signs in to"
  UserAccount |o--o{ SupportGrant : requests
  StaffMember |o--o{ SupportGrant : approves
  CustomerProfile ||--|{ Person : "holds people"
  CustomerProfile |o--o{ CustomerProfile : "merged into"
  CustomerProfile ||--o{ CustomerNote : has
  StaffMember ||--o{ CustomerNote : writes
  StaffMember |o--o{ CustomerProfile : blocks
  CustomerProfile ||--o{ CustomerDuplicateDismissal : "is dismissed as duplicate"
  StaffMember ||--o{ CustomerDuplicateDismissal : dismisses
  UserAccount |o--o{ PersonalDataAccess : performs
  UserAccount |o--o{ AuditLogEntry : performs
  UserAccount |o--o{ CentreSnapshot : requests
  UserAccount |o--o{ CentreRestore : requests
  Centre |o--o{ UserAccount : "trial accounts (trialCentreId)"
  Centre |o--o| TrialSignup : "provisioned by"
  CustomerProfile ||--o{ NotificationOutbox : receives

  Centre {
    uuid id PK
    string slug UK "subdomain"
    string customDomain UK "nullable"
    CentreStatus status
    Currency currency "immutable after creation"
    Language defaultLanguage
    string timezone "IANA, default Europe/Prague"
    timestamptz suspendedAt "nullable; set iff status = suspended (CHECK)"
    bool moduleReservations "module flags default true (Choice 127)"
    bool modulePasses
    bool moduleVouchers
    bool moduleCredit
    bool moduleOnlinePayments
    bool moduleStudentStatus
    bool moduleBenefitCards
    bool moduleCheckIn
    CentreKind kind "standard | trial; CHECK trial iff trialExpiresAt"
    timestamptz trialExpiresAt "nullable; set iff kind = trial"
  }
  CentreSnapshot {
    uuid id PK
    uuid centreId "no FK: outlives restores, travels between databases"
    SnapshotKind kind
    SnapshotStatus status
    uuid requestedByAccountId FK "nullable, SetNull"
    string schemaFingerprint
    bigint byteSize
    jsonb counts "rows per table; aggregates only"
    timestamptz expiresAt
  }
  CentreRestore {
    uuid id PK
    uuid centreId "no FK"
    uuid snapshotId "no FK: may come from another database"
    uuid preRestoreSnapshotId "nullable, no FK"
    RestoreStatus status
    uuid requestedByAccountId FK "nullable, SetNull"
  }
  TrialSignup {
    uuid id PK
    uuid centreId FK,UK "nullable until provisioned; Cascade"
    TrialStatus status
    bytes clientHash "HMAC of the client IP, never the IP"
    bytes statusTokenHash "sha256 of the status-poll token"
    Language language
    string slugToken UK
    string keycloakSubject UK "nullable"
  }
  CentreSite {
    uuid id PK
    uuid centreId FK, UK
    uuid logoDocumentId FK "nullable"
    uuid mapDocumentId FK "nullable, static map image"
    string accentColor
    string secondaryColor
    string tertiaryColor "nullable, not editable in v1"
    string fontPairKey "curated list in code, default manrope"
    int termsVersion "bumped on every terms text change"
  }
  CentrePhoto {
    int id PK
    uuid centreId FK
    uuid documentId FK
    int sortOrder
  }
  CentreSettings {
    uuid id PK
    uuid centreId FK, UK
    int holdMinutes "default 15"
    CheckInMode checkInMode "default when_needed"
    bool selfCheckInEnabled "never with off"
    int lateCancelLimitCount "0 = off"
    int lateCancelPeriodDays
    int lateCancelDepositMinor
    int maxCourtsAtOnce "default 4; 1–8"
    int reminderLeadHours "0 = off, default 24"
    intArray creditTopUpPresetsMinor "at most 6; empty = no presets"
    bool creditCustomAmountAllowed
    int creditCustomMinMinor "nullable"
    int creditCustomMaxMinor "nullable"
    int creditExpiryMonths "nullable = never; 3-120"
    timestamptz creditExpiryChangedAt "nullable; a warning sent before it proves nothing"
    TopUpRuleMode topUpRuleMode "default off; needs Kredit"
    int topUpRuleMinor "0-10 000 000; above 0 while on"
    timestamptz topUpRuleSince "nullable; when first_booking was last turned on"
    bool creditPayoutAllowed
    int anonymiseAfterMonths "default 36; 12–120"
  }
  CentreCompany {
    uuid id PK
    uuid centreId FK, UK
    string legalName
    string ico "nullable; required before a payment"
    string dic "nullable"
    string[] addressLines
    Country country
    bool vatPayer
  }
  SupportGrant {
    uuid id PK
    uuid centreId FK
    uuid granteeAccountId FK "the requesting platform admin"
    string reason
    timestamptz approvedAt "nullable = not yet approved"
    timestamptz validUntil "approvedAt + at most 72 h"
    uuid grantedByStaffId FK "nullable until approved"
    timestamptz declinedAt
    timestamptz revokedAt
  }
  UserAccount {
    uuid id PK
    string keycloakSubject UK "deleted:<id> on a nameless anchor"
    string email UK "lower-cased, CHECK; deleted+<id>@invalid once stripped"
    string firstName "nullable, mirrored from Keycloak"
    string lastName "nullable, mirrored"
    timestamptz erasureRequestedAt "nullable; sign-ins refused from here"
    timestamptz erasedAt "nullable; removed 24 h later unless a deactivated membership holds it"
    uuid trialCentreId FK "nullable; trial-only account, Restrict"
  }
  StaffMember {
    uuid id PK
    uuid centreId FK
    uuid userAccountId FK "UK with centreId"
    StaffRole role
    bool canRefund
    bool canExport
    timestamptz invitationSentAt
    timestamptz activatedAt "first 2FA sign-in"
    timestamptz lastSignInAt "token auth_time"
    timestamptz deactivatedAt
  }
  CustomerProfile {
    uuid id PK
    uuid centreId FK
    uuid userAccountId FK "nullable = desk profile; UK with centreId"
    uuid mergedIntoId FK "nullable; always a live profile (chains flattened)"
    timestamptz mergedAt "set iff mergedIntoId"
    string customerNumber UK "per centre; default from customer_number_seq, imported kept"
    string emailNormalized UK "per centre among unmerged profiles (partial)"
    string phoneE164 "indexed, trigram-indexed, not unique"
    string phoneRaw "as entered or imported"
    Language language
    BookingPickMode preferredPickMode
    bool reminderEmails "default true"
    bool trustedPayLater
    timestamptz bookingLimitLiftedAt
    string entryToken UK "nullable, per centre; never in the copy"
    uuid blockedByStaffId FK "nullable"
    timestamptz blockedAt "manual block, nullable"
    string blockReason "staff-internal"
    timestamptz lastActivityAt "last sign-in here or the source's last visit; bookings are not mirrored"
    timestamptz importedLastVisitAt "the source's last visit; nullable, null after erasure"
    timestamptz anonymisedAt "set with deletedAt; contacts null"
  }
  Person {
    uuid id PK
    uuid centreId FK
    uuid customerProfileId FK
    PersonRelation relation "v1 only self"
    string firstName
    string lastName
    date dateOfBirth "nullable"
  }
  CustomerNote {
    uuid id PK
    uuid centreId FK
    uuid customerProfileId FK
    uuid authorStaffId FK
    string text "1-500, plain"
  }
  PersonalDataAccess {
    bigint id PK
    uuid centreId FK
    uuid actorAccountId FK "nullable, SetNull"
    uuid customerProfileId "no FK: outlives a restore (Choice 60)"
    uuid documentId FK "nullable, pending: document access"
    uuid supportGrantId "nullable, set for support_view; no FK (Choice 60)"
    DataAccessKind kind
  }
  CustomerDuplicateDismissal {
    int id PK
    uuid centreId FK
    uuid profileAId FK "the smaller id"
    uuid profileBId FK "UK with profileAId"
    uuid dismissedByStaffId FK
  }
  AuditLogEntry {
    bigint id PK
    uuid centreId FK "nullable = platform action"
    uuid actorAccountId FK
    ActorKind actorKind
    string entityType
    string entityId
    jsonb oldValues
    jsonb newValues
  }
  NotificationOutbox {
    uuid id PK
    uuid centreId FK
    uuid recipientProfileId FK
    NotificationKind kind
    Language language
    string dedupeKey UK "UK per centre"
    OutboxStatus status
    int attempts
    timestamptz claimedAt
    timestamptz sentAt
    NotificationOutcome outcome
    jsonb payload "ids, instants and amounts, no PII"
    timestamptz sendAfter
  }
```

### 2. Catalogue and pricing

```mermaid
erDiagram
  Activity ||--o{ ResourceActivity : "is served by"
  Resource ||--o{ ResourceActivity : serves
  Resource |o--o{ OpeningSchedule : "has own hours"
  OpeningSchedule ||--o{ OpeningHours : "has ranges"
  Resource |o--o{ OpeningException : "has exceptions"
  Resource ||--o{ ResourceClosure : "is closed by"
  Activity ||--o{ AddOn : offers
  Activity ||--o{ PriceList : "is priced by"
  PriceList |o--o| PriceList : supersedes
  PriceList ||--|{ PriceRow : "has rows"
  PriceRow ||--o{ PriceCell : "has cells"
  CustomerGroup ||--o{ PriceCell : "is column of"
  PriceList ||--o{ Surcharge : adds
  CustomerGroup ||--o{ CustomerGroupMembership : "has members"
  Activity |o--o{ DiscountRule : scopes

  Activity {
    uuid id PK
    uuid centreId FK
    uuid cancellationPolicyId FK "pending: per-activity policies (not v1)"
    string name "UK among non-archived, case-insensitive"
    SportPreset sportPreset "nullable = custom; never renames"
    bool customRacket "custom only (CHECK)"
    int slotMinutes "15, 30 or 60"
    int minMinutes
    int maxMinutes
    int[] offeredMinutes
    int horizonDays
    BookingPickMode defaultPickMode
    bool calendarModeEnabled
    bool timeSlotsModeEnabled
    PaymentMethod[] paymentMethods "default gateway, credit (BKG-3)"
    bool payLaterAllowed
    bool bookable "false = no resources, desk draw only"
    timestamptz archivedAt
  }
  Resource {
    uuid id PK
    uuid centreId FK
    CourtSurface surface "nullable = not stated"
    string surfaceName "nullable; only with surface other (CHECK)"
    bool indoor
    bool floodlights
    int seasonStartMmdd "nullable = all year; start > end wraps the year"
    int seasonEndMmdd
    timestamptz archivedAt
  }
  ResourceActivity {
    int id PK
    uuid centreId FK
    uuid resourceId FK
    uuid activityId FK "UK with resourceId"
  }
  OpeningSchedule {
    uuid id PK
    uuid centreId FK
    uuid resourceId FK "nullable = whole centre"
    date validFrom "UK with scope"
    bool usesCentreHours "resource only"
  }
  OpeningHours {
    int id PK
    uuid centreId FK
    uuid scheduleId FK
    int weekday "1-7, ISO"
    int opensMinute "0-1439"
    int closesMinute "1-1440"
  }
  OpeningException {
    uuid id PK
    uuid centreId FK
    uuid resourceId FK "nullable = whole centre; null for public_holiday"
    OpeningExceptionKind kind
    date dateFrom
    date dateTo
    int opensMinute "nullable = closed"
    int closesMinute
    string reason "the label shown"
  }
  ResourceClosure {
    uuid id PK
    uuid centreId FK
    uuid resourceId FK
    timestamptz startsAt
    timestamptz endsAt "no overlap per resource (exclusion)"
    ClosureReasonKind reasonKind
    string reason
  }
  AddOn {
    uuid id PK
    uuid centreId FK
    uuid activityId FK
    string name "UK per activity among non-archived, case-insensitive"
    int priceMinor
    ChargeUnit unit
    bool onlineEnabled
    int vatRateBp "nullable = the price list rate (PAY-4, ADM-4)"
    timestamptz archivedAt
  }
  CustomerGroup {
    uuid id PK
    uuid centreId FK
    string name "UK among non-archived, case-insensitive"
    GroupJoinRule joinRule "automatic = default group, one per centre"
    GroupValidityKind validityKind
    date validUntilDate "until_date"
    int validUntilMmdd "yearly"
    int validityMonths "months"
    bool payLaterAllowed
    int maxCourtsAtOnce "nullable; 1–8"
    timestamptz archivedAt
  }
  CustomerGroupMembership {
    int id PK
    uuid centreId FK
    uuid groupId FK
    uuid customerProfileId FK
    uuid grantedByStaffId FK "nullable; staff who granted or verified at the desk"
    uuid membershipId FK "nullable; the membership that manages this row, sold or imported"
    GroupMembershipSource source
    date validFrom
    date validUntil "nullable = permanent; no overlap per profile and group"
    timestamptz revokedAt
  }
  PriceList {
    uuid id PK
    uuid centreId FK
    uuid activityId FK
    uuid supersedesId FK "nullable"
    string name
    PriceListStatus status "published: no overlap per activity and filter"
    date validFrom
    date validTo "nullable = open-ended"
    PriceUnit unit
    int vatRateBp
    CourtSurface surfaceFilter "nullable = any"
    bool indoorFilter "nullable = any"
  }
  PriceRow {
    uuid id PK
    uuid centreId FK
    uuid priceListId FK
    int[] weekdays
    bool publicHoliday
    int startMinute "0-1425"
    int endMinute "15-1440"
  }
  PriceCell {
    int id PK
    uuid centreId FK
    uuid priceRowId FK
    uuid groupId FK "UK with priceRowId"
    int amountMinor
  }
  Surcharge {
    int id PK
    uuid centreId FK
    uuid priceListId FK
    string name
    int amountMinor
    ChargeUnit unit
    int[] weekdays "empty only with publicHoliday"
    bool publicHoliday
    int fromMinute
    int toMinute
    bool appliesIndoor "nullable = any"
    bool appliesFloodlit "nullable = any"
    CourtSurface appliesSurface "nullable = any"
  }
  DiscountRule {
    uuid id PK
    uuid centreId FK
    uuid activityId FK "nullable = all"
    DiscountKind kind
    int value "bp or minor"
    bool stackable
    jsonb conditions
    date validFrom
    date validTo
    timestamptz archivedAt
  }
```

### 3. Booking, check-in, benefit cards

```mermaid
erDiagram
  CancellationPolicy ||--|{ CancellationTier : "has tiers"
  CancellationPolicy |o--o| CancellationPolicy : supersedes
  CancellationPolicy ||--o{ Booking : governs
  Booking ||--|{ BookingParticipant : "is attended by"
  Booking ||--o{ BookingEvent : "has history"
  Booking |o--o{ Attendance : records
  CheckInKiosk |o--o{ Attendance : "self check-ins"
  Booking ||--o| BenefitCardUse : "is paid with"
  BenefitProvider ||--o{ BenefitCoverage : covers
  BenefitProvider ||--o{ BenefitCardUse : "is used in"

  CancellationPolicy {
    uuid id PK
    uuid centreId FK
    uuid supersedesId FK "nullable"
    RefundTarget refundTarget
    timestamptz archivedAt "one non-archived per centre"
  }
  CancellationTier {
    int id PK
    uuid centreId FK
    uuid policyId FK
    int beforeStart "null for the no-show tier"
    TimeUnit beforeStartUnit "null for the no-show tier"
    FeeKind feeKind
    int feeValue "bp or minor"
    bool noShow "exactly one per policy"
  }
  Booking {
    uuid id PK
    uuid centreId FK
    uuid resourceId FK
    uuid activityId FK
    uuid orderId FK "Order ||--|{ Booking: one order holds 1–8 bookings"
    uuid bookerProfileId FK "booker and payer"
    uuid cancellationPolicyId FK "version at hold time"
    uuid createdByStaffId FK "nullable"
    BookingStatus status
    BookingSource source
    BookingOrigin origin "imported_history is immutable and outside XC-7"
    timestamptz startsAt
    timestamptz endsAt "XC-7 exclusion over the range"
    timestamptz holdExpiresAt "set while held"
    timestamptz originalHoldExpiresAt "nullable; set while the checkout page is away"
    bool payLater
    string qrToken "UK per centre"
    jsonb pricingTrace
    int version
  }
  BookingParticipant {
    int id PK
    uuid centreId FK
    uuid bookingId FK
    uuid personId FK "UK with bookingId"
  }
  BookingEvent {
    bigint id PK
    uuid centreId FK
    uuid bookingId FK
    uuid actorAccountId FK "nullable"
    BookingEventKind kind
    BookingStatus fromStatus
    BookingStatus toStatus
    ActorKind actorKind
    bool limitStrike "late cancel or no-show (BKG-7)"
    jsonb details
  }
  BookingWatch {
    uuid id PK
    uuid centreId FK
    uuid customerProfileId FK
    uuid activityId FK
    date date "one live watch per profile, activity, day"
    WatchPart part
    timestamptz notifiedAt
  }
  Attendance {
    uuid id PK
    uuid centreId FK
    uuid personId FK "Person, diagram 1"
    uuid bookingId FK "nullable, P4 camp session"
    uuid staffId FK "nullable; the desk member who checked in"
    uuid kioskId FK "nullable; set for self_service only"
    date day "UK with person and booking among live rows"
    CheckInMethod method
    timestamptz checkedInAt
    uuid activityId FK "nullable, entry only; Activity, diagram 2"
    uuid passUseId FK "nullable, entry only; PassUse.uid, diagram 5 (Choice 130)"
    uuid membershipId FK "nullable, entry only; Membership, diagram 5"
    string clientRequestId UK "nullable, per centre"
  }
  CheckInKiosk {
    uuid id PK
    uuid centreId FK
    uuid createdByStaffId FK "StaffMember, diagram 1"
    string tokenHash "sha256 hex, UK per centre"
    timestamptz lastUsedAt
    timestamptz revokedAt "revoked, never deleted"
  }
  BenefitProvider {
    uuid id PK
    uuid centreId FK
    string name "UK per centre, case-insensitive"
    string mark "up to 3 characters, the calendar mark"
    bool enabled
  }
  BenefitCoverage {
    int id PK
    uuid centreId FK
    uuid providerId FK "UK with activityId"
    uuid activityId FK "Activity, diagram 2"
    int minutesPerCard
  }
  BenefitCardUse {
    int id PK
    uuid centreId FK
    uuid bookingId FK "UK; one provider per booking"
    uuid providerId FK
    uuid confirmedByStaffId FK "nullable"
    int cardsDeclared "0 when first shown at the desk"
    int minutesPerCard "snapshot at declaration"
    int cardsUsed "null until check-in"
    int coveredMinutes "null until check-in"
    int coveredMinor "null until check-in; counts as settled"
    timestamptz confirmedAt "null until check-in"
  }
```

### 4. Sales, ledger, payments, billing, documents

```mermaid
erDiagram
  Order ||--|{ OrderLine : contains
  Order ||--|{ OrderDuePart : "is due in"
  Order ||--o| LedgerAccount : "is tracked in"
  CustomerProfile ||--o| LedgerAccount : "holds credit in"
  BenefitProvider ||--o| LedgerAccount : "owes through"
  LedgerTransaction ||--|{ LedgerEntry : balances
  LedgerAccount ||--o{ LedgerEntry : "is posted by"
  OrderDuePart |o--o{ LedgerEntry : "is allocated"
  Booking |o--o{ LedgerEntry : "is allocated"
  StaffMember |o--o{ LedgerTransaction : records
  CustomerProfile ||--o{ Payment : pays
  StaffMember |o--o{ Payment : records
  Payment ||--|{ PaymentPart : "goes to"
  OrderDuePart ||--o{ PaymentPart : "is paid by"
  Order ||--o{ PaymentPart : "is paid by"
  Booking |o--o{ PaymentPart : "is paid by"
  Order |o--o{ Payment : "is held for"
  PaymentGatewayAccount |o--o{ Payment : processes
  Payment |o--o| LedgerTransaction : posts
  Payment |o--o{ PaymentGatewayEvent : "is notified by"
  Order ||--o{ Refund : "is refunded by"
  Payment |o--o{ Refund : "returns via"
  Booking |o--o{ Refund : "is refunded by"
  StaffMember |o--o{ Refund : issues
  Refund ||--|| LedgerTransaction : posts
  Refund |o--o| LedgerTransaction : "is reversed by"
  NumberSeries |o--o{ BillingDocument : numbers
  Order |o--o{ BillingDocument : "is documented by"
  Payment |o--o{ BillingDocument : "is receipted by"
  Refund |o--o| BillingDocument : "is credited by"
  BillingDocument |o--o{ BillingDocument : corrects
  CustomerProfile |o--o{ BillingDocument : "is the subject of"
  Document |o--o| BillingDocument : renders

  Order {
    uuid id PK
    uuid centreId FK
    uuid customerProfileId FK "payer"
    uuid createdByStaffId FK "nullable"
    OrderStatus status
    Currency currency
  }
  OrderLine {
    int id PK
    uuid uid UK "what a holding references; a restore re-keys id"
    uuid centreId FK
    uuid orderId FK
    uuid bookingId FK "nullable"
    uuid addOnId FK "nullable"
    uuid productId FK "nullable"
    uuid priceListId FK "nullable"
    uuid priceRowId FK "nullable"
    uuid customerGroupId FK "nullable"
    uuid discountRuleId FK "nullable"
    OrderLineKind kind "reversal negates a moved revision; imported = source amount as-is"
    string label "the quoted name of a surcharge or add-on"
    int revision "the booking's price revision; a move adds one"
    int quantity
    int unitPriceMinor
    int amountMinor
    int vatRateBp
  }
  OrderDuePart {
    uuid id PK
    uuid centreId FK
    uuid orderId FK
    int seq "UK with orderId"
    DuePartPurpose purpose
    int amountMinor
    timestamptz dueAt
  }
  LedgerAccount {
    uuid id PK
    uuid centreId FK
    LedgerAccountKind kind
    uuid customerProfileId FK "nullable, one per owner"
    uuid orderId FK "nullable, one per owner"
    uuid giftVoucherId FK "nullable, UK"
    uuid passId FK "nullable, UK"
    uuid benefitProviderId FK "nullable, one per owner"
    Currency currency
    int version "owner accounts only"
  }
  LedgerTransaction {
    uuid id PK
    uuid centreId FK
    uuid actorStaffId FK "nullable"
    LedgerTransactionKind kind
    ActorKind actorKind
    Currency currency
    timestamptz occurredAt
  }
  LedgerEntry {
    bigint id PK
    uuid centreId FK
    uuid transactionId FK
    uuid accountId FK
    uuid orderDuePartId FK "nullable"
    uuid bookingId FK "nullable, set at posting (Choice 89)"
    bigint amountMinor "signed, debit positive"
  }
  Payment {
    uuid id PK
    uuid centreId FK
    uuid customerProfileId FK
    uuid heldOrderId FK "nullable"
    uuid gatewayAccountId FK "nullable"
    uuid ledgerTransactionId FK "UK, null until paid"
    uuid recordedByStaffId FK "nullable"
    Tender tender "credit = drawn from customer_credit; voucher = redeemed from gift_voucher"
    PaymentProvider provider "nullable"
    string providerTransactionId "UK with centre and provider"
    PaymentStatus status
    int amountMinor "what the tender took"
    int roundingMinor "cash, signed"
    int tenderedMinor "nullable, printed"
    Currency currency
    bool testMode "pinned at creation"
    timestamptz paidAt
    int creditReservedMinor "gateway only; counted while the payment is live"
    timestamptz testCreditVoidedAt "nullable"
    uuid giftVoucherId FK "voucher tender only"
    uuid reservedVoucherId FK "gateway only; counted while live"
    int reservedVoucherMinor
    uuid reservedAllowanceId FK "gateway only; counted while live"
    int reservedUses
  }
  PaymentPart {
    uuid id PK
    uuid centreId FK
    uuid paymentId FK
    uuid orderId FK
    uuid orderDuePartId FK
    uuid bookingId FK "nullable"
    int amountMinor
  }
  PaymentGatewayAccount {
    uuid id PK
    uuid centreId FK
    PaymentProvider provider
    string merchantId
    bytes secretCiphertext
    string keyRef
    bool testMode
    timestamptz wentLiveAt
    timestamptz archivedAt
  }
  PaymentGatewayEvent {
    bigint id PK
    uuid centreId FK
    uuid paymentId FK "nullable"
    PaymentProvider provider
    string providerEventKey "UK with centre and provider"
    string sourceIp
    GatewayEventOutcome outcome
    timestamptz processedAt
  }
  Refund {
    uuid id PK
    uuid centreId FK
    uuid orderId FK
    uuid paymentId FK "nullable = to credit"
    uuid bookingId FK "nullable"
    uuid ledgerTransactionId FK "UK"
    uuid reversalTransactionId FK "nullable, UK"
    uuid staffId FK "nullable = customer or system"
    ActorKind actorKind
    RefundTarget target
    Tender tender "nullable = credit"
    RefundStatus status
    RefundReason reason
    string note "nullable, cleared at erasure"
    int amountMinor
    int roundingMinor "cash, signed"
    string providerRefundId "nullable; Comgate returns none"
  }
  NumberSeries {
    uuid id PK
    uuid centreId FK
    BillingDocumentKind kind "UK with centreId"
    string pattern "e.g. JIH-{YYYY}-{NNNNNN}, continues the source series"
    int year "continues the source series"
    int startNumber "numbering continues after migration"
    int nextNumber "starts at startNumber, only goes up"
  }
  BillingDocument {
    uuid id PK
    uuid centreId FK
    uuid numberSeriesId FK "nullable = imported or test"
    uuid paymentId FK "nullable"
    uuid refundId FK "nullable"
    uuid orderId FK "nullable"
    uuid subjectProfileId FK "nullable, kept after anonymisation"
    uuid originalDocumentId FK "nullable"
    uuid documentId FK "nullable until rendered"
    string number "UK with centreId"
    BillingDocumentKind kind
    int totalMinor
    Currency currency
    jsonb vatBreakdown
    jsonb snapshot
    jsonb buyer "nullable; invoices only"
    date retainUntil
    timestamptz issuedAt
  }
  Document {
    uuid id PK
    uuid centreId FK
    uuid subjectProfileId FK "nullable"
    DocumentKind kind
    DocumentSensitivity sensitivity
    string storageKey UK
    string encryptionKeyRef "nullable"
    date retainUntil "nullable"
  }
```

### 5. Products: passes, memberships, vouchers, discount codes

```mermaid
erDiagram
  Product ||--o{ ProductPassItem : includes
  Product ||--o{ Pass : "is sold as"
  Pass ||--|{ PassAllowance : grants
  PassAllowance ||--o{ PassUse : "is drawn by"
  Product ||--o{ Membership : "is sold as"
  Membership |o--o{ Pass : "issues free hours as"
  Membership |o--o{ CustomerGroupMembership : grants
  Product ||--o{ GiftVoucher : "is sold as"
  DiscountRule ||--o{ DiscountCode : "is offered by"
  DiscountCode ||--o{ DiscountCodeRedemption : "is redeemed by"
  Pass |o--o| LedgerAccount : "holds value in"
  GiftVoucher |o--o| LedgerAccount : "holds value in"

  Product {
    uuid id PK
    uuid centreId FK
    uuid grantsGroupId FK "membership only"
    uuid freeTimeActivityId FK "membership only"
    ProductKind kind
    ProductStatus status
    string name
    int priceMinor
    int vatRateBp
    int validityMonths "1, 3, 6, 12; nullable"
    date validUntilDate "nullable; not with validityMonths"
    int periodMonths "membership: 1 to 36 months"
    int horizonDays "membership, nullable"
    int freeMinutesPerPeriod "membership, nullable"
    int voucherValueMinor "gift voucher; equals priceMinor"
    bool soldOnline
    bool soldAtDesk
  }
  ProductPassItem {
    int id PK
    uuid centreId FK
    uuid productId FK
    uuid activityId FK "UK with productId"
    int uses
    int minutesPerUse
  }
  Pass {
    uuid id PK
    uuid centreId FK
    uuid productId FK
    uuid holderProfileId FK
    uuid orderLineId FK "OrderLine.uid; nullable, UK; null when issued by membership or imported"
    uuid membershipId FK "nullable"
    date validFrom
    date validUntil "nullable"
    timestamptz voidedAt
  }
  PassAllowance {
    uuid id PK
    uuid centreId FK
    uuid passId FK
    uuid activityId FK "UK with passId"
    int usesGranted "imported = source total, or remaining when unknown"
    int minutesPerUse
    int valuePerUseMinor "copied at sale, source value or 0 when imported"
    int version
  }
  PassUse {
    bigint id PK
    uuid uid UK "per centre; what Attendance references (Choice 130)"
    uuid centreId FK
    uuid allowanceId FK
    uuid bookingId FK "nullable"
    uuid actorStaffId FK "nullable"
    PassUseKind kind
    int delta "minus n use, plus n return"
    ActorKind actorKind
    PassAdjustReason reason "adjustment only"
    string clientRequestId UK "nullable, a desk write's replay key"
  }
  Membership {
    uuid id PK
    uuid centreId FK
    uuid productId FK
    uuid customerProfileId FK
    uuid orderLineId FK "OrderLine.uid; nullable, UK; null = imported"
    date startsOn
    date endsOn
    int horizonDays "copied"
    int freeMinutesPerPeriod "copied"
    timestamptz reminderSentAt
    timestamptz voidedAt
  }
  GiftVoucher {
    uuid id PK
    uuid centreId FK
    uuid productId FK
    uuid orderLineId FK "OrderLine.uid; nullable, UK; null = imported"
    uuid purchaserProfileId FK "nullable = imported or erased"
    uuid documentId FK "PDF, nullable until prepared or imported"
    string codeHash "UK when set; sha256; null until prepared"
    string codeLast4 "null until prepared"
    int faceValueMinor
    Currency currency
    date validUntil "nullable"
    timestamptz voidedAt
  }
  DiscountCode {
    uuid id PK
    uuid centreId FK
    uuid discountRuleId FK
    string code "UK per centre, citext; generated"
    date validFrom
    date validTo
    int maxUses "nullable"
    int maxUsesPerCustomer "nullable"
    int version
    timestamptz archivedAt
  }
  DiscountCodeRedemption {
    int id PK
    uuid centreId FK
    uuid discountCodeId FK
    uuid orderId FK "UK with discountCodeId"
    uuid customerProfileId FK
  }
  CodeAttempt {
    bigint id PK
    uuid centreId FK
    uuid customerProfileId FK "nullable; failures only"
    string ipHash
  }
```

### 6. Import

```mermaid
erDiagram
  ImportSource ||--o{ ImportBatch : "is run as"
  ImportSource ||--o{ ExternalRef : "identifies"
  ImportSource ||--o{ ImportTombstone : "remembers erasures of"
  ImportBatch ||--o{ ExternalRef : "created or updated"
  ImportBatch ||--o{ ImportedPayment : "loaded"
  ImportBatch |o--o{ ConsentRecord : "imported"
  ImportBatch |o--o| Document : "reports in"
  SupportGrant ||--o{ ImportBatch : "authorises"
  UserAccount |o--o{ ImportBatch : "started"
  CustomerProfile ||--o{ ConsentRecord : "gives"
  CustomerProfile ||--o{ ImportedPayment : "paid, before the move"
  Order |o--o{ ImportedPayment : "was paid by"

  ImportSource {
    uuid id PK
    uuid centreId FK
    ImportSystem system
    string label UK "per centre, e.g. CLUBSPIRE export 2027"
    timestamptz archivedAt
  }
  ImportBatch {
    uuid id PK
    uuid centreId FK
    uuid sourceId FK
    uuid startedByAccountId FK "nullable, the grantee; null once that account is removed"
    uuid supportGrantId FK
    uuid reportDocumentId FK "nullable"
    uuid preImportSnapshotId "no FK, ERD Choice 29"
    ImportBatchStatus status
    timestamptz cutoverAt "history boundary"
    jsonb counts "per entity type"
    jsonb reconciliation "source, expected, found"
    timestamptz verifiedAt
    timestamptz wentLiveAt "set by golive; a written batch without it holds the centre"
  }
  ImportedPayment {
    uuid id PK
    uuid centreId FK
    uuid customerProfileId FK
    uuid orderId FK "nullable"
    uuid importBatchId FK
    int amountMinor "signed, source amount"
    Currency currency
    timestamptz paidAt
  }
  ImportTombstone {
    bigint id PK
    uuid centreId FK
    uuid sourceId FK
    string hash UK "keyed hash, with centreId"
    ImportTombstoneKind kind
  }
  ExternalRef {
    bigint id PK
    uuid centreId FK
    uuid sourceId FK
    uuid lastBatchId FK
    ImportEntityType entityType
    string externalId "UK with sourceId and entityType"
    string entityId "our PK as text, indexed"
    string checksum "hash of source row, skips unchanged on re-run"
  }
  ConsentRecord {
    bigint id PK
    uuid centreId FK
    uuid customerProfileId FK
    uuid importBatchId FK "nullable"
    ConsentKind kind
    bool granted
    ConsentSource source
    int termsVersion "nullable"
    timestamptz givenAt "original date, also for imports"
  }
```

## Entities

Every entity is **tenant-scoped (centre_id + RLS)** unless its Purpose says **platform-level**.

| Entity | Table | Purpose | Spec refs |
|---|---|---|---|
| Centre | `centre` | **Platform-level.** The tenant root: slug (subdomain) and optional custom domain for address resolution, status and suspension date, the eight module flags, currency, language, timezone, and its kind (`standard` or a self-service `trial` with its expiry). It carries no RLS (no personal data). Its rows are created only by the platform admin. | XC-1, XC-4, PLT-1, PLT-2, NFR-8, MOD-1 |
| CentreSnapshot | `platform_centre_snapshot` | **Platform-level.** One export of a single centre: kind, status, schema fingerprint, size, sha256, per-table counts, expiry. The encrypted archive lives in the snapshot store, never in the document store; bts_app has no access. | XC-6, PLT-3, XC-27 |
| CentreRestore | `platform_centre_restore` | **Platform-level.** One restore of a snapshot into a suspended or absent centre, with its automatic pre-restore snapshot. | XC-6, PLT-3, NFR-10 |
| TrialSignup | `platform_trial_signup` | **Platform-level.** One anonymous trial request: provisioning state, per-client cap key, status-poll token hash; deleted with its centre. bts_app has no access. | PLT-5 |
| CentreSite | `centre_site` | 1:1 with the centre: the look (logo, accent + secondary, font pair key; contrast checked on write, palette derived on read) and public details (tagline, description, address, map point and its static map image, phone, e-mail, terms / rules / privacy texts as plain text, terms version and date). | TEN-2, TEN-3, TEN-6, ADM-3 |
| CentrePhoto | `centre_photo` | The public photos, in order, pointing to public-sensitivity Documents. | TEN-6 |
| CentreSettings | `centre_settings` | 1:1 with the centre: the current booking rules (hold time, repeat late-canceller count, period, deposit, courts at once, the top-up rule before booking online); later cards add their columns. Live values, audited, never versioned. | BKG-4, BKG-7, XC-12, customer-booking §18.2, centre booking rules plan §1 |
| CentreCompany | `centre_company` | 1:1 with the centre: company details for receipts and invoices (name, IČO, DIČ, address, country, VAT payer). The country drives retention. | ADM-4, PAY-4 |
| SupportGrant | `centre_support_grant` | A platform admin's request for access to one centre's customer data, approved by the centre admin for at most 72 h, declinable and revocable; states are derived from the timestamps. | XC-20 |
| UserAccount | `identity_user_account` | **Platform-level.** The local mapping of one Keycloak identity (sub, e-mail); mirrors the Keycloak name; written only through `app_sync_user_account`. It is shared across centres. Hard-deleted 24 h after its Keycloak user is gone; a deactivated staff membership keeps it as a nameless anchor (Choice 83). Profiles then SetNull. An account a trial signup created carries `trialCentreId` and is deleted with that trial. | AUTH-1, AUTH-4, GDPR-4, PLT-5 |
| StaffMember | `identity_staff_member` | Staff membership per centre: role plus the Refund and Export grants. This is the api's authorisation source (Choice 2). Invitation, activation (first 2FA sign-in) and last sign-in for the staff screen (Choice 23). Deactivated, never deleted. | AUTH-4, ADM-2, §2.2, XC-15 |
| CustomerProfile | `customer_profile` | The customer at one centre: normalised contact fields (`emailNormalized`, unique per centre among unmerged profiles; `phoneE164`, indexed, not unique; `phoneRaw` as entered or imported), language, pick-mode preference, trusted pay-later flag, BKG-7 limit lift, the manual staff block (blockedAt, blockReason, blockedByStaffId: no online booking or purchase at this centre, desk service still allowed), and lastActivityAt (for expiry and anonymisation; taken from the source's last visit on import), and importedLastVisitAt (the source's last visit, kept for the staff list's last visit). Consents live in ConsentRecord. Walk-in and imported profiles have no account until claimed (automatically only by sign-up with the same verified e-mail; a phone match is confirmed at the desk). GDPR deletion anonymises the profile in place: an anonymised profile keeps its row and id, with a fixed label as the person's name and every contact and link null. A merge points the duplicate at a live survivor and moves its bookings, orders, memberships and notes; consents, documents and access logs stay on the duplicate. E-mail is unique among unmerged profiles. Search folds names, phone and e-mail through tenant-scoped trigram indexes. | AUTH-1, AUTH-2, AUTH-5, BKG-5, BKG-7, BKG-14, CUS-1, CUS-4, CUS-7, GDPR-1–4, PLT-4 |
| Person | `customer_person` | A human attendee owned by a profile. It holds the name and the optional date of birth. Version 1 has exactly one `self` person per profile (partial unique). P4 family members are more rows. | XC-25, AUTH-3 (readiness), AUTH-2 |
| CustomerNote | `customer_note` | Staff notes on the customer card: plain text, author, date. Soft-deleted. | CUS-2 |
| PersonalDataAccess | `audit_personal_data_access` | Append-only log of staff and support views of a customer's personal data: card opens (once per actor and profile per 5 minutes), every support read with its grant; hover cards and booking panels of the reception calendar (hover_view, booking_view, coalesced like card opens); later exports and document downloads. | XC-16, CUS-5, CAL-2, XC-20, XC-25 |
| CustomerDuplicateDismissal | `customer_duplicate_dismissal` | A pair of profiles staff marked as not duplicates, so the suggestion does not return. | CUS-4 |
| AuditLogEntry | `audit_log_entry` | Append-only log of staff and platform actions on bookings, money, customers and settings, with old and new values. A null `centre_id` means a platform action (seen by platform admins only). | ADM-5, XC-26, XC-11 |
| NotificationOutbox | `notification_outbox` | E-mails written in the same transaction as their cause and sent by a worker. The dedupe key allows one row per event (for example one closure e-mail per booking); a crash can repeat a send, with the same `Message-ID`. The payload holds ids, instants and amounts only; the address and look are read at send time. Sign-up and reset e-mails are Keycloak's. | NOT-1–3, RES-7, BKG-16, CRD-5, STU-2, MEM-2 |
| Activity | `catalogue_activity` | A bookable sport. Holds the granularity (slot, min/max, offered lengths), the customer horizon and the pick modes; payment methods, pay-later, cancellation policy and desk-only flag arrive with their cards. Which sport it is (`sportPreset`, icon and racket flag; null = custom), independent of its name. Archived, never deleted. | RES-1, RES-4, RES-9, BKG-14, BKG-3, BKG-5, PAS-1 |
| Resource | `catalogue_resource` | A court or lane: attributes (surface, indoor, floodlights) and a yearly season as MMDD bounds that may wrap the year. The name of an `other` surface, a label only. Name unique among non-archived resources sharing an activity. Archived, never deleted. | RES-1, RES-3, RES-8, RES-10 |
| ResourceActivity | `catalogue_resource_activity` | Join table: which activities a resource serves (a multi-purpose court serves several). | RES-1 |
| OpeningSchedule | `catalogue_opening_schedule` | One version of the weekly hours for the centre or one resource, in force from `validFrom` until the next version; a resource version can defer to the centre's hours. Past versions are immutable. | RES-2, XC-26 |
| OpeningHours | `catalogue_opening_hours` | One range of one weekday in a schedule version, in minutes of the local day (24:00 = 1440). A weekday without rows is closed. | RES-2 |
| OpeningException | `catalogue_opening_exception` | Date-based exceptions for the centre or one resource: public holidays (closed or changed hours; also the price-grid holiday row), closed days, changed hours. No overlaps per scope. Soft-deleted. | RES-2, PRC-2 |
| ResourceClosure | `catalogue_resource_closure` | A temporary closure of one resource between two instants with a reason kind and text. Never cancels a booking: affected bookings are those overlapping it, found by query. Soft-deleted. | RES-2, RES-7 |
| AddOn | `catalogue_add_on` | An optional extra per activity, priced per booking or per hour, offered online or at the desk only. No stock. | RES-5 |
| CustomerGroup | `pricing_customer_group` | A centre-defined price column with one way in (automatic default, manual, desk-verified) and the validity rule new memberships copy. One default group per centre, created with it. Carries the pay-later flag and an optional higher court limit for its members. Archived, never deleted. | PRC-3, PRC-4, XC-26, BKG-5, customer-booking §18.2 |
| CustomerGroupMembership | `pricing_group_membership` | A profile's membership with validFrom/validUntil copied at grant, valid on the date of play; revoked, never deleted; no overlap per profile and group. | PRC-3, PRC-4, STU-1, MEM-1, XC-26, XC-27 |
| PriceList | `pricing_price_list` | A named grid for one activity over a date range with VAT rate, unit and an optional resource-attribute filter. Drafts are edited; published lists are immutable and superseded from an effective date; published lists of one activity and filter never overlap (exclusion). | PRC-1, PRC-2, PRC-8, RES-8, XC-26 |
| PriceRow | `pricing_price_row` | A day set (weekdays and/or public holidays) × a band in minutes of the local day; no overlap per weekday within a list. | PRC-2, PRC-5, PRC-10 |
| PriceCell | `pricing_price_cell` | The price for a row × a group; a missing cell = the default group's price. | PRC-2, PRC-4 |
| Surcharge | `pricing_surcharge` | A named conditional add-on (weekdays and/or public holidays, window, resource attributes), per hour or per booking, versioned with its list. | PRC-6 |
| DiscountRule | `pricing_discount_rule` | A discount evaluated by the pricing engine beside the grid: percent or amount, a stackable flag, and typed jsonb conditions. Version 1 uses it behind discount codes. P4 sibling and repeat-week rules are more rows. | XC-25, VOU-2, PRC-7 |
| CancellationPolicy | `booking_cancellation_policy` | The centre's fee tiers and refund target as a version; every change inserts a new version and archives the previous one; a booking keeps the version it was held under. | BKG-6, XC-25, XC-26 |
| CancellationTier | `booking_cancellation_tier` | A fee tier: before-start threshold in any unit, percent or fixed fee; exactly one no-show tier per policy. | BKG-6, BKG-9, XC-25 |
| Booking | `booking` | A reservation of one resource over `[startsAt, endsAt)`. Holds the status, the booker/payer profile, the order (whose lines are the price snapshot; one order holds the 1–8 courts of one selection, each booking with its own lines, status and QR), the policy version, the opaque QR token, `pricingTrace` (the inputs the engine used), an optimistic `version`, and its `origin` (native, imported future, or imported history; `imported_history` rows are immutable, enforced by the service and a trigger). **XC-7:** a `btree_gist` exclusion constraint over (resource_id, `tstzrange(starts_at, ends_at)`) where status not in (cancelled, expired) and origin is not `imported_history`, hand-SQL in the migration. A held row past its expiry counts as expired for every reader; insert paths expire overlapping stale holds before writing. While the checkout page is away, `holdExpiresAt` is shortened and `originalHoldExpiresAt` keeps the expiry its return restores. | BKG-1–11, BKG-13, XC-7, XC-12, PRC-7, CHK-1, XC-27 |
| BookingParticipant | `booking_participant` | Join table of who attends: a booking × a person. Version 1 has one row (the booker's self person). | XC-25 |
| BookingEvent | `booking_event` | Append-only history of status changes, released holds, moves, fee waivers and lifted limits, with who and when; `limitStrike` marks late cancellations and no-shows counted by BKG-7. | BKG-10, BKG-7, BKG-8, BKG-9 |
| BookingWatch | `booking_watch` | A signed-in customer's watch on a sold-out day or part of it (afternoon, evening); one live watch per profile, activity and day; dead once the day passes. | BKG-16 |
| Attendance | `checkin_attendance` | Who came: one row per participant per booking and centre-local day, written by check-in (desk scan, desk without a code, or self check-in at a paired tablet). Soft-deleted when reception undoes a check-in the same day. `bookingId` is nullable, ready for camp sessions, or an entry with no booking, taken from a pass or a membership. | CHK-0–3, CHK-5, XC-25 |
| CheckInKiosk | `checkin_kiosk` | An entrance tablet paired by staff for self check-in. Holds only the sha256 of its token; revoked by the centre admin, never deleted. | CHK-0 |
| BenefitProvider | `benefit_provider` | A benefit-card scheme a centre accepts (MultiSport, student confirmations), with its calendar mark. Turned off, never deleted. | BEN-1 |
| BenefitCoverage | `benefit_coverage` | Minutes of play one card covers, per provider × activity. No row: not covered. Applies to new bookings; a use keeps its own snapshot. | BEN-1, XC-26 |
| BenefitCardUse | `benefit_card_use` | One booking's cards: declared at checkout or first shown at the desk, confirmed at check-in. The confirmed covered amount counts as settled; the row drives the remainder and the monthly report (a query). | BEN-2–5 |
| Order | `sales_order` | Every sale (booking, top-up, product, fee) is an order with a payer. Its total is the sum of its lines; its balance is its ledger account. A credit top-up or payout is an order with no booking. | XC-25, BKG-2, BKG-13, CRD-1, PAS-2, VOU-1 |
| OrderLine | `sales_order_line` | Priced lines (court time per band, surcharge, add-on, discount, fee, product, top-up, imported) with references to the rule that priced them. An `imported` line carries the source amount, label and VAT as-is with no price list, so source prices that do not match our grid are kept unchanged. Together they form the PRC-7 snapshot and are never edited: a move appends `reversal` lines for the previous revision and the new revision's lines; a fee adds one line. Replaced only while the booking is held. A holding sold on a line references its `uid`, which a restore keeps; `id` is re-keyed. | PRC-5–8, BKG-6, BKG-8, BKG-13 |
| OrderDuePart | `sales_order_due_part` | An instalment of an order: purpose (charge or fee), amount and due time. A pay-later charge falls due at the booking's end; a fee is due at once. Outstanding = amount − settlement allocated to it (ledger, P2). A move re-plans the booking's charge part (amount, and the due time when paid later) in place; fee parts never change. | XC-25, BKG-5, BKG-8, BKG-13 |
| LedgerAccount | `ledger_account` | A double-entry account. Kinds: customer credit, order (receivable), gift voucher, pass, benefit provider, and per-centre system accounts (revenue, gateway, cash, terminal, breakage, write-off, cash rounding, migration equity). Owner accounts bump an optimistic `version`; system accounts have one row per centre and are never locked. A customer-credit balance is never negative, and `pass` and `gift_voucher` accounts never go past zero. | XC-10, CRD-3, CRD-6, BKG-13, VOU-1 |
| LedgerTransaction | `ledger_transaction` | One atomic posting (kind, actor, time), written in the same DB transaction as its cause. Its entries sum to zero. At cutover one `opening_balance` transaction per account (remaining customer credit, remaining voucher value, amount owed on an imported debt order) is posted against the centre's `migration_equity` account. | XC-10, XC-11, CRD-2, CRD-5, PLT-4 |
| LedgerEntry | `ledger_entry` | An append-only signed amount on one account, carrying the due part and booking it was allocated to at posting. Every balance is a sum over these rows; balances are never stored. | XC-10, CRD-6, NFR-9 |
| Payment | `payment` | One sum by one tender: gateway, cash, terminal (with the staff member), credit drawn, or a voucher redeemed. Goes to due parts through `PaymentPart`. Unique per (centre, provider, transaction). A live gateway payment reserves credit, voucher value and uses by columns, drawn only when it is paid. Pinned to its gateway account and test mode. The daily summary is a query over it. | PAY-1, PAY-2, PAY-5, PAY-6, XC-13, CRD-2 |
| PaymentPart | `payment_part` | Where a payment goes: a due part and, for a charge, a booking. The ledger entries are written from these rows. | PAY-2, BKG-13, XC-25 |
| PaymentGatewayAccount | `payment_gateway_account` | The centre's merchant connection, with the secret stored as ciphertext plus a key reference. Replaceable: the old row is archived. | PAY-1, ADM-4, XC-18 |
| PaymentGatewayEvent | `payment_gateway_event` | Every received notification, unique per (centre, provider, event key); holds no payload. For Comgate the key is the transId plus status. Processed exactly once, after the status-API confirmation. Received on the centre's own address, so the tenant is known. | XC-9 |
| Refund | `payment_refund` | Money back from one payment, or to credit: reason code, who, status. `accepted` means the gateway accepted the request. A failed refund posts a reversal. | PAY-3, XC-11, BKG-6, RES-7 |
| NumberSeries | `billing_number_series` | The centre's number pattern per document kind. The number is taken by an atomic UPDATE … RETURNING. `startNumber`, `pattern` and `year` continue the source series after migration; `nextNumber` starts at `startNumber` and a trigger only lets it go up. | PAY-4, ADM-4, PLT-4 |
| BillingDocument | `billing_document` | A receipt, invoice or credit note with its centre-unique number and a full snapshot. Immutable. A receipt holds no customer name. An issued invoice keeps its buyer through GDPR anonymisation until `retainUntil`, when buyer and PDF are removed and number and amounts stay. | PAY-4, GDPR-1, TEN-5, PLT-4 |
| Document | `document` | A stored file: kind, sensitivity class, optional encryption key reference, retention date, checksum; bytes in the document store (filesystem driver in v1); images re-encoded on upload, with pixel size; immutable. Access to non-public files is logged. | XC-25, PAY-4, VOU-1, TEN-6, GDPR-1 |
| Product | `product` | A sellable product: pass, membership or gift voucher, with kind-specific columns guarded by CHECK constraints. Edits affect future sales only. Archived, never deleted. | PAS-1, MEM-1, VOU-1, XC-26 |
| ProductPassItem | `product_pass_item` | The services in a pass product: activity × uses × minutes per use. | PAS-1, PAS-2 |
| Pass | `product_pass` | A sold (or membership-issued) pass with its own validity copied at sale; voidable with a refund. One per order line. | PAS-1–3, MEM-1, XC-26 |
| PassAllowance | `product_pass_allowance` | Per-activity uses granted and value per use, copied from the product at sale (`valuePerUseMinor` pins the `pass_settlement` amount; source value or 0 when imported). An imported pass grants the source total, or the remaining uses when the total is unknown. Remaining = granted + Σ PassUse.delta, never below 0 (trigger). | PAS-2, PAS-3, XC-10, PLT-4 |
| PassUse | `product_pass_use` | Append-only usage record with a `kind`: −n for a booking (ceil(length / minutesPerUse)), +n when returned, a desk visit to a non-bookable service, an admin's adjustment with a reason code, and one `opening_balance` for uses spent in the source system. | PAS-2, XC-10, PLT-4 |
| Membership | `product_membership` | A sold membership period. It grants a CustomerGroupMembership (source membership, until endsOn), copies the horizon and free time, and issues free hours as a Pass per period. Manual renewal with a reminder. Voidable with a refund; one per order line. | MEM-1, MEM-2, PRC-3 |
| GiftVoucher | `product_gift_voucher` | A bearer voucher with its face value. Its balance is its ledger account, so a partial redemption keeps the rest. The code is generated when the PDF is rendered and stored only as a hash; until then it cannot be redeemed. The purchaser link is cleared on erasure; the voucher stays valid. | VOU-1, VOU-3, XC-10 |
| DiscountCode | `product_discount_code` | A generated code (optional prefix plus 12 random characters; imported ones as they were; unique per centre, case-insensitive) pointing at a DiscountRule, with validity, a use limit and an optimistic `version`. | VOU-2, VOU-3 |
| DiscountCodeRedemption | `product_discount_code_redemption` | One use of a code on an order. Uses = count of rows. | VOU-2 |
| CodeAttempt | `product_code_attempt` | A failed voucher or code attempt, per profile and address hash, written in its own transaction. Blocks guessing for a time. Pruned after an hour. | VOU-3 |
| ImportSource | `import_source` | A system a centre's data comes from (CLUBSPIRE, another vendor, CSV). One centre can have several. Tenant-scoped. | PLT-4, XC-6 |
| ImportBatch | `import_batch` | One staging → validate → dry-run → commit run. Holds status, cutover instant, per-type counts and the report Document; authorised by a support grant; carries the reconciliation totals; progress per step. Tenant-scoped. | PLT-4, XC-6 |
| ExternalRef | `import_external_ref` | Generic mapping from an external id to our row. Unique per (source, entity type, external id), so re-runs upsert. Several external ids can map to one row (merged duplicates). Every imported row is traceable. Tenant-scoped. | PLT-4, CUS-4 |
| ImportedPayment | `imported_payment` | A read-only record of a payment made in the old system: never a `Payment`, no ledger link, not refundable. Anonymous through its profile after erasure. | XC-27, GDPR-1 |
| ImportTombstone | `import_tombstone` | A keyed hash of an erased person's source id or e-mail, so a re-import does not bring them back. Removed when the source is archived. | XC-27, GDPR-1, GDPR-4 |
| ConsentRecord | `customer_consent` | Append-only log of terms, privacy and marketing consents: granted or withdrawn, source (including imported, with the original date), terms version. The current consent is the latest record. Tenant-scoped. | GDPR-3, XC-17 |

## Enums

- `CentreStatus`: `active`, `suspended`, `prelive`
- `CentreKind`: `standard`, `trial`
- `Currency`: `CZK`, `EUR`
- `Language`: `cs`, `en`
- `SnapshotKind`: `manual`, `pre_restore`, `pre_import`
- `SnapshotStatus`: `running`, `ready`, `failed`, `expired`
- `RestoreStatus`: `running`, `completed`, `failed`
- `TrialStatus`: `provisioning`, `ready`, `failed`
- `StaffRole`: `reception`, `centre_admin`
- `PersonRelation`: `self`, `child`, `partner`, `other`
- `ActorKind`: `customer`, `staff`, `platform_admin`, `system`, `import`
- `DataAccessKind`: `card_view`, `hover_view`, `export`, `document_download`, `support_view`, `booking_view`, `entry_view`
- `NotificationKind`: `booking_confirmed`, `booking_reminder`, `booking_cancelled`, `booking_moved`, `booking_expired`, `resource_closure`, `watch_slot_free`, `payment_receipt`, `refund_issued`, `credit_expiry_warning`, `student_status_expiry`, `membership_expiry`
- `OutboxStatus`: `pending`, `sending`, `sent`, `skipped`, `failed`
- `NotificationOutcome`: `no_address`, `stale`, `too_late`, `rejected`, `retries_exhausted`, `no_source`, `suppressed`
- `BookingPickMode`: `calendar`, `time_slots`
- `PaymentMethod`: `gateway`, `credit`, `pass`, `voucher`, `benefit_card`
- `CourtSurface`: `clay`, `carpet`, `concrete`, `hard`, `artificial_grass`, `wood`, `sand`, `other`
- `SportPreset`: `squash`, `badminton`, `tennis`, `padel`, `table_tennis`, `pickleball`, `volleyball`, `beach_volleyball`, `nohejbal`, `basketball`, `football`, `floorball`, `handball`, `bowling`, `billiards`, `climbing`, `fitness`, `group_class`, `swimming`, `ice_skating`, `sauna`, `wellness`, `massage`, `kids_club`
- `OpeningExceptionKind`: `public_holiday`, `closed_day`, `changed_hours`
- `ClosureReasonKind`: `repair`, `tournament`, `other`
- `ChargeUnit`: `per_booking`, `per_hour`
- `PriceUnit`: `per_hour`, `per_slot`
- `PriceListStatus`: `draft`, `published`, `archived`
- `GroupJoinRule`: `automatic`, `manual`, `desk_verified`, `membership`
- `GroupValidityKind`: `permanent`, `until_date`, `yearly`, `months`, `document`
- `GroupMembershipSource`: `manual`, `desk_verified`, `customer_claimed`, `membership`, `imported`
- `DiscountKind`: `percent`, `amount`
- `CheckInMode`: `when_needed`, `off`, `everyone`
- `TopUpRuleMode`: `off`, `first_booking`, `every_booking`
- `RefundTarget`: `credit`, `original_method`
- `TimeUnit`: `minutes`, `hours`, `days`
- `FeeKind`: `percent`, `fixed`
- `BookingStatus`: `held`, `confirmed_unpaid`, `confirmed_paid`, `checked_in`, `completed`, `cancelled`, `no_show`, `expired`
- `BookingSource`: `online`, `desk`
- `BookingOrigin`: `native`, `imported`, `imported_history`
- `BookingEventKind`: `created`, `status_changed`, `hold_released`, `moved`, `fee_waived`, `limit_lifted`
- `CheckInMethod`: `desk_scan`, `desk_manual`, `self_service`, `imported`
- `OrderStatus`: `open`, `settled`, `cancelled` (`settled` stays unused, Choice 96)
- `OrderLineKind`: `court_time`, `surcharge`, `add_on`, `discount`, `cancellation_fee`, `no_show_fee`, `product`, `credit_top_up`, `imported`, `reversal`, `credit_payout`
- `DuePartPurpose`: `charge`, `fee`
- `WatchPart`: `all_day`, `afternoon`, `evening`
- `LedgerAccountKind`: `customer_credit`, `order`, `gift_voucher`, `pass`, `benefit_provider`, `revenue`, `gateway_clearing`, `cash`, `card_terminal`, `credit_breakage`, `write_off`, `cash_rounding`, `migration_equity`
- `LedgerTransactionKind`: `order_charge`, `payment`, `credit_top_up`, `credit_spend`, `voucher_issue`, `voucher_redeem`, `pass_settlement`, `benefit_settlement`, `refund`, `fee_waiver`, `credit_expiry`, `credit_payout`, `profile_merge`, `opening_balance`, `order_adjustment`, `imported_settlement`
- `Tender`: `gateway`, `cash`, `card_terminal`, `credit`, `voucher`
- `PaymentProvider`: `comgate`, `stripe`, `trial_simulator`
- `PaymentStatus`: `created`, `pending`, `paid`, `cancelled`, `failed`
- `RefundStatus`: `pending`, `sending`, `accepted`, `needs_check`, `failed`
- `RefundReason`: `closure`, `customer_request`, `service_problem`, `price_change`, `recording_error`, `other`, `customer_cancelled`, `payment_too_late`, `surplus`, `credit_payout`
- `GatewayEventOutcome`: `processed`, `duplicate`, `ignored_unknown`, `mismatch`
- `Country`: `CZ`, `SK`
- `BillingDocumentKind`: `receipt`, `invoice`, `credit_note`
- `DocumentKind`: `centre_logo`, `centre_photo`, `centre_map`, `receipt_pdf`, `invoice_pdf`, `credit_note_pdf`, `voucher_pdf`, `data_export`, `import_report`
- `DocumentSensitivity`: `public`, `internal`, `personal`, `special_category`
- `ProductKind`: `pass`, `membership`, `gift_voucher`
- `ProductStatus`: `active`, `archived`
- `PassUseKind`: `booking`, `return`, `desk_visit`, `adjustment`, `opening_balance`
- `PassAdjustReason`: `recording_error`, `goodwill`, `other`
- `ConsentKind`: `terms`, `privacy`, `marketing`
- `ConsentSource`: `sign_up`, `account_settings`, `desk`, `imported`, `checkout`
- `ImportSystem`: `clubspire`, `csv`, `other`
- `ImportBatchStatus`: `staged`, `dry_run_reported`, `committing`, `committed`, `failed`, `reverted`
- `ImportEntityType`: `activity`, `resource`, `price_list`, `customer_group`, `customer_profile`, `person`, `group_membership`, `product`, `pass`, `membership`, `gift_voucher`, `booking`, `order`, `ledger_account`, `billing_document`, `add_on`, `opening_schedule`, `opening_exception`, `resource_closure`, `company`, `number_series`, `discount_code`, `visit`, `credit_balance`, `debt`, `past_payment`, `benefit_provider`
- `ImportTombstoneKind`: `external_id`, `email`

## Design choices

1. **Names live on Person, not on CustomerProfile.** Taken: every profile has one `self` Person now. Alternative: put the name on the profile and add Person in P4. Why: XC-25 requires that attendees slot in later without restructuring bookings, attendance or search.
2. **Staff centre membership, role and the Refund/Export grants live in the api DB (`identity_staff_member`).** Keycloak keeps only identity, 2FA and the realm roles `staff` and `platform_admin`. Alternative: centre roles as token claims, per the §6 recommendation. Why: revocation takes effect at once, one person can hold different roles per centre, and no Keycloak admin-API sync is needed. This settles part of the open Keycloak tenant-model question.
3. **A double-entry ledger** (accounts per customer credit, order, voucher, pass and provider, plus centre system accounts). Alternative: a single-entry wallet ledger with separate voucher and receivable tables. Why: combined payments (MultiSport + credit + card), receivables, refunds and fee waivers all reconcile, and every balance is a sum.
4. **Every sale is an Order** with immutable lines (the PRC-7 snapshot) and due parts settled through the ledger, including credit top-ups and fees. Alternative: payments attached directly to bookings, with a jsonb price snapshot. Why: one checkout and settlement path, and instalments come for free (XC-25).
5. **The BKG-13 debt is "an outstanding due part past its due time"**: a fee adds a line plus a due part due now, and a pay-later part falls due at the booking's end. Alternative: a separate Debt/Receivable entity. Why: no second source of truth for what is owed.
6. **XC-26 pattern:** (a) what a customer holds copies its terms (pass allowances, membership horizon, group validUntil) or references an immutable version (cancellation policy, price list); (b) price lists and cancellation policies are immutable once used, and an edit creates a superseding row from an effective date; (c) in-use configuration gets `archivedAt` and FK `Restrict`, never a delete; (d) live centre settings are plain current values with old and new values audited. Alternative: generic valid_from/valid_to temporal versioning on every config table. Why: smaller, and it covers every case the spec names.
7. **Delete semantics:** configuration is archived (not in `SOFT_DELETE_MODELS`, so FK reads keep resolving). `SOFT_DELETE_MODELS` is limited to CustomerNote, OpeningException, ResourceClosure (Choice 31), BookingWatch and Attendance (Choice 68). Customer deletion anonymises CustomerProfile and Person in place and keeps orders and billing documents. UserAccount is hard-deleted. Ledger, history and log tables are append-only. Alternative: soft-delete everything. Why: soft-deleted configuration would vanish from bookings that still reference it.
8. **One `Product` table with a `kind`** (pass, membership, gift voucher) and CHECK-guarded kind columns. Pass services are Activities, with sauna as a non-bookable activity. Alternative: three product tables plus a separate Service entity. Why: one catalogue, one sale flow, fewer joins. The cost is nullable columns.
9. **Membership free hours are issued as a Pass per period.** Alternative: a separate free-time allowance ledger. Why: one usage mechanism for "uses left".
10. **Composite tenant foreign keys** `(centre_id, x_id) → (centre_id, id)` for every tenant-to-tenant reference. Alternative: plain FKs plus RLS. Why: Postgres FK checks bypass RLS, so a plain FK can silently link rows across centres. Consequence: optional composite FKs cannot use `SetNull`, so they use `Restrict`.
11. **Benefit providers are per-centre rows**, not a platform catalogue. Alternative: a platform catalogue (MultiSport defined once) with per-centre enablement. Why: centre-specific schemes ("student confirmations") use the same table, and reports are per centre anyway.
12. **Code storage:** gift-voucher codes are stored only as a sha256 hash (the PDF Document holds the code). Discount codes are stored in plain text (citext, unique per centre). The booking QR is an opaque random token, globally unique. Alternative: store voucher codes in plain text. Why: a leaked DB must not leak spendable money.
13. **External ids live in one generic `ExternalRef` table**, not in `external_id` columns. Alternative: an `externalSource` + `externalId` column pair on every importable table. Why: one upsert path, several source systems per centre, it works for the integer-key child tables too, and duplicates merge by mapping several external ids to one row. The cost is that `entityId` has no foreign key, so the importer checks it.
14. **Money and use balances arrive as one opening entry per account at cutover.** Alternative: replay the full source ledger history. Why: the source history cannot be checked against our posting rules, and one entry is enough to keep every balance a sum of entries (XC-10). The source statement is still kept, read-only, in the batch's report Document; customers see one "Převedený zůstatek" line in their wallet.
15. **Past imported bookings are stored in `booking` with `origin = imported_history`**, outside the double-booking constraint and never changeable by the app; imported future bookings stay fully under the constraint. Alternative: a separate archive table for historical bookings. Why: the customer card, the late-cancel and no-show counts (BKG-7) and the GDPR export see one history, while live bookings keep full XC-7 protection.
16. **A walk-in or imported profile is claimed automatically only by sign-up with the same verified e-mail; a phone-number match only offers the claim, and reception confirms it at the desk.** This departs from the spec wording. Alternative: automatic claim by phone (the AUTH-5 call). Why: phone numbers are unverified in version 1 (SMS is P4), so automatic phone claim would let anyone take over an imported profile with its credit and passes.
17. **Consents become an append-only `ConsentRecord` log**, replacing `CustomerProfile.termsVersionAccepted` and `marketingConsentAt`. Alternative: keep those columns and add a source column. Why: consent must be provable: what, when, how and from which system, including the date it was originally given in the source.
18. **Imported activities, resources and price lists land as `draft` / archived configuration for the admin to review.** Alternative: import price lists as published. Why: history never depends on them (imported orders keep the source price as-is), source price models rarely fit our grid exactly, and a wrong live price is worse than a short review step.
19. **A failed or bad import is undone by restoring the centre's export snapshot (XC-6, PLT-3), taken just before commit.** Alternative: undo row by row from `ExternalRef`. Why: the restore is already tested per centre, and it also reverts side effects such as merges and number-series changes.

20. **A manual staff block lives on CustomerProfile** (`blockedAt`, `blockReason`, `blockedByStaffId`), so it is per centre. A blocked customer cannot book or buy online at that centre; reception can still serve them at the desk; credit, passes and history stay; block and unblock are audited. A platform-wide disable of a sign-in is a Keycloak user disable and needs no table. Alternative: block on UserAccount (platform-wide). Why: one centre's problem customer is not every centre's, and walk-in profiles have no account to block.

21. **UserAccount mirrors the login name** (`firstName`, `lastName`) from the token. Alternative: Keycloak admin-API enrichment at read time. Why: ADR-0010 forbids external calls inside the tenant transaction, and GDPR-4 already defines the login as e-mail + password + name.
22. **E-mail as lower-cased `text` + CHECK instead of `citext`** (`identity_user_account.email`, `customer_profile.emailNormalized`). Same semantics; no extension or Prisma preview feature.
23. **StaffMember's activation and last-sign-in columns** (`invitationSentAt`, `activatedAt` = first 2FA sign-in, `lastSignInAt` = token `auth_time`). Alternative: read Keycloak credentials and events. Why: no admin-API reads per list, and "Aktivní" means "has signed in with 2FA here".
24. **The derived palette is computed on read, never stored** (centre-look). CentreSite keeps only the colours as entered; the light and dark palettes (onAccent, accentInk, accentStrong, tints) are derived from them on every read. Alternative: store the derived palette. Why: one algorithm, no stale palette when the algorithm changes, and a stored colour that no longer passes is still readable through its suggestion.
25. **`fontPairKey` is text without a CHECK; an unknown key reads as the default** (`manrope`). Alternative: a Postgres enum or CHECK. Why: the curated list lives in code, so a pair can be removed later without a migration.
26. **The map is a server-rendered OpenStreetMap image stored as a Document** (kind `centre_map`), never a third-party embed. Alternative: an embedded map widget. Why: viewers' IPs never reach a third party, and the image is cached like any other public file.
27. **Document carries width, height, content type, size and sha256 columns.** Alternative: read them from the stored file. Why: images render without layout shift from the DTO alone, and the sha256 is the immutable file's ETag.
28. **Snapshots are catalog-driven encrypted archives in a separate store** (platform-administration). Alternative: per-model exporters, or `pg_dump` with a filter. Why: new tables are covered automatically, and only the BYPASSRLS role runs it.
29. **Job rows carry `centreId` without an FK** (`CentreSnapshot`, `CentreRestore`). Why: they survive a restore and a cross-database move.
30. **Opening hours are schedule versions** (`OpeningSchedule` header + `OpeningHours` ranges; resources-opening-hours). Alternative: rows dated by `validFrom` alone. Why: an all-closed week and "back to the centre's hours" are representable, a version has one id for audit and import, and past versions are immutable (XC-26).
31. **Closures are their own entity with instants** (`ResourceClosure`), not an `OpeningException` kind. Alternative: one table with per-kind nullable columns. Why: a closure is an event that crosses midnight and DST like a booking; RES-7 overlaps it with bookings by `tstzrange`; the mockup lists closures and exceptions separately.
32. **Times of day are minutes of the local day (`int`), not `time`.** Alternative: Postgres `time`. Why: 24:00 is a valid closing time, and Prisma maps `time` to a `Date`, which invites time-zone bugs.
33. **Columns owned by later cards are added by those cards:** `Activity.paymentMethods`, `payLaterAllowed`, `cancellationPolicyId`, `bookable`; `AddOn.vatRateBp`. Alternative: add them now with guessed defaults. Why: a guessed VAT rate or payment set would be an invented domain claim, and their owners decide the defaults.
34. **`AddOn.onlineEnabled`.** Alternative: every add-on offered everywhere. Why: the mockup's "Jen na recepci" toggle (e.g. a towel sold only at the desk).
35. **Closure flags are derived, never stored** (RES-7). A booking is flagged while an active closure overlaps it; moving or cancelling the booking, or deleting the closure, clears the flag with no write. Alternative: a flag column on `Booking`. Why: there is no second source of truth to keep in sync.
36. **A group has a join rule and a validity rule**, replacing `kind` and `defaultValidityMonths`. Alternative: the approved kind and months. Why: the mockup's one way in and validities ("do konce platnosti karty", "do 30. 6. každého roku", "trvale") do not fit months, and a senior group is desk-verified without being a student group.
37. **Membership validity counts on the date of play.** Alternative: the quoting date. Why: deterministic per slot.
38. **Price lists and surcharges carry a `name`.** Why: the mockup's "Název" and the checkout's "Osvětlení" line.
39. **The most specific matching list wins** (surface + indoor > surface > indoor > none); the exclusion makes the winner unique. Alternative: forbid overlapping filters. Why: a centre-wide list plus one for a single surface (Hřiště) is the common case.
40. **Columns owned by later cards come with them:** `CustomerGroup.payLaterAllowed`; `CustomerGroupMembership.verifiedByStaffId`, `cardType`, `membershipId`; `AddOn.vatRateBp`; the `DiscountRule` table. Same reason as Choice 33.
41. **`PriceRow` has a uuid key, not a sequence** (pricing T1). Alternative: the approved `int` key. Why: `PriceCell` (and later `OrderLine`) reference the row, and a snapshot restore re-keys sequence-backed keys, so no foreign key may point at one (tenancy invariant).
42. **A surcharge's day set is weekdays and/or public holidays, like a price row's** (`Surcharge.publicHoliday`, pricing T4 review). Alternative: weekdays only. Why: the drawn surcharge dialog offers "Svátky"; a weekday surcharge still applies on a holiday of a listed weekday.
43. **Holds expire lazily and by a sweep.** Readers treat a held row past `holdExpiresAt` as expired; insert paths expire overlapping stale holds in their transaction; a cron sweep writes the status, the event and the e-mails. Alternative: a constraint predicate on `now()` (impossible: not immutable), or the sweep alone. Why: correctness never depends on a scheduler, and hosting has no cron yet.
44. **Lines and due parts are a draft while the booking is held.** Alternative: freeze at hold. Why: add-ons are chosen on the checkout page, after the hold.
45. **`OrderDuePart` has a uuid key and a `purpose`.** Alternative: the approved `int` key, no purpose. Why: ledger entries and payments will reference it (Choice 41), and the interim debt rule counts fee parts only.
46. **The refund target lives on the cancellation policy only**; `CentreSettings.defaultRefundTarget` is dropped. Why: one place, versioned with the fees it belongs to.
47. **`BookingEvent.limitStrike` and kind `hold_released`.** Alternative: re-derive strikes from fees and policies; filter released holds by `details`. Why: a strike is a fact at the time it happens (XC-26), and both are indexable columns.
48. **A watch stores a named part of the day**, not a free time range. Alternative: the approved `fromTime` / `toTime`. Why: the mockup offers three fixed parts; minutes would invite ranges nobody can pick.
49. **The QR token is unique per centre**, not globally. Why: a single-centre restore (XC-6) must not collide with rows of another database; check-in always knows the centre.
50. **One centre-wide cancellation policy in v1.** Alternative: `Activity.cancellationPolicyId` now. Why: not drawn; the column stays pending (Choice 33).
51. **Search folds through one immutable function in expression indexes** (`app_search_fold`), with `btree_gin` putting `centre_id` into each trigram index. Alternative: a stored search column, or one global trigram index. Why: one definition with nothing to keep in sync, and a centre's search never scans other centres' rows.
52. **`CustomerGroupMembership.grantedByStaffId`** replaces the pending `verifiedByStaffId`. Why: manual grants and desk verifications are both desk grants; one column answers "who" for both (the card's "ověřila Petra K."). Drawn as an attribute in diagram 2 only, as every foreign key into another diagram is.
53. **A support grant starts as the platform admin's request** (`reason`, `approvedAt`, `declinedAt`; `grantedByStaffId` null until approved). Alternative: the centre admin types the grantee's e-mail. Why: the grant binds the requester's own account, never an e-mail (ADR-0018), and the centre admin cannot list platform admins.
54. **Duplicate dismissals are their own table.** Alternative: a flag on the profile. Why: "not a duplicate" is a fact about a pair, and a third profile with the same phone must still be suggested.
55. **E-mail is unique among unmerged profiles only** (partial unique). Why: a merged duplicate keeps its row as evidence without blocking the survivor from taking its e-mail.
56. **A merge moves ownership and leaves evidence.** Mutable rows that belong to the customer re-point to the survivor; append-only rows and the duplicate's self person stay and are reached through `mergedIntoId`. Alternative: re-point everything, or union at every reader. Why: append-only tables cannot be updated by design, and eligibility, debt, strikes and prices must see one profile without each reader knowing about merges.
57. **Booking today and last visit are derived from bookings**, not stored. Alternative: maintain `lastActivityAt` on every booking write. Why: no second source of truth; `lastActivityAt` keeps its approved GDPR meaning and arrives with that card.
58. **`CustomerNote.text`** is added (the approved block listed keys only).
59. **One court limit, per group, most permissive wins** (`CentreSettings.maxCourtsAtOnce`, `CustomerGroup.maxCourtsAtOnce`, later `BenefitProvider.maxCourtsAtOnce`). Alternative: separate selection and hold limits, or a per-activity limit. Why: a selection is held as N holds, so one number describes both; groups already carry pay later and prices for the date of play.
60. **`PersonalDataAccess` is append-only for the platform role too, and names the profile and the grant without a foreign key** (like `AuditLogEntry.entityId`). Alternative: keep the RESTRICT keys and let a restore delete and re-append the log, as it does the consent log. Why: a restore never deletes append-only rows, so views written after a snapshot survive it, and an append-only table may not reference a table the restore deletes from.
61. **`Person` stores its folded names** (`searchName`, `searchFirst`, `searchLast`, set by a trigger through `app_search_fold`), and the search indexes are on them; this supersedes the expression indexes of Choice 51. Alternative: keep only expression indexes. Why: measured at 50 000 customers on PostgreSQL 17, the pinned fold ran four to eight times per matched row and a broad name search took 0.8–1 s against NFR-1's 300 ms; on the stored names it stays under the budget. The trigger is still the one fold, so nothing else can drift.
62. **Calendar flags are derived, including "outside shortened hours".** A booking outside its resource's open hours of the day is flagged like one under a closure (Choice 35), never stored or e-mailed. Why: one mechanism; hours change rarely and the flag clears itself when the booking moves or the hours return.
63. **A move appends `reversal` lines and the next revision's lines** (`OrderLine.revision`). Alternative: edit the lines; a new order per move; a `reversesLineId` FK (impossible: `OrderLine` has an int key, Choice 41). Why: the confirmed price stays provable (PRC-7) and the current price is one filter.
64. **A move re-plans the charge due part in place.** Alternative: append signed adjustment parts. Why: due parts stay non-negative, the pay-later due time follows the new end, and a settlement allocated to the part stays attached.
65. **Desk bookings are confirmed at once** (`source desk`, `createdByStaffId`, no hold). Why: the staff member is present; holds exist to stop customers parking courts (XC-12).
66. **Completion is written by a sweep from the mode and the desk reasons, not derived per read.** Alternative: an effective status computed by every reader, as for stale holds. Why: the reasons need money and membership reads that a list or a search cannot afford per row; a 5-minute lag only delays a label.
67. **`checked_in` is final; `completed` is a presumption a no-show may overrule.** Alternative: complete checked-in bookings too; or a grace period before completion. Why: "who came" stays provable, and a forgotten no-show can still be marked the next day (calendar call 9).
68. **Attendance is soft-deleted on undo**, with a partial unique among live rows. Why: who undid what stays visible (`updatedBy`), and a re-check-in writes a fresh row.
69. **Self check-in uses paired device tokens** (`CheckInKiosk`), not a staff session on an unattended tablet or the customer's QR alone. Why: an unattended staff session exposes customer data; a QR-only public route would let anyone record attendance from home.
70. **`CustomerGroupMembership.cardType` and `StudentCardType` are dropped**, closing the pending column of Choice 40. Alternative: store the card type at verification. Why: STU-1 needs only the status and its expiry, so XC-14's data minimisation leaves nothing the type would be stored for.
71. **Sending is at-least-once with a stable `Message-ID`.** Alternative: at-most-once (mark before sending). Why: a lost confirmation hurts more than a rare duplicate.
72. **Whether an e-mail is still true is decided at send time.** Alternative: cancel rows from every later cause. Why: no cause has to know about earlier rows, and retries cannot reorder facts.
73. **Reminders are written by a sweep inside the lead window.** Alternative: a row at confirmation with a future `sendAfter`. Why: lead changes and moves need no maintenance.
74. **The customer's reminder toggle is a profile column, not a `ConsentRecord`.** Why: a reminder is a service message; consent records are for what needs proof (GDPR-3).
75. **Coverage is one live row, without `validFrom`; the use snapshots `minutesPerCard`.** Alternative: dated versions, as approved. Why: a snapshot already keeps every booking true (XC-26), the audit log has old and new values, and nothing asks for a future-dated change.
76. **`BenefitProvider.archivedAt` is dropped;** a provider is turned off, never removed. Alternative: an archive with restore. Why: "enabled" already ends new use and a row in the report must keep resolving; two end states would mean two rules.
77. **One provider per booking** (`UK bookingId`, was `bookingId + providerId`). Alternative: several schemes on one court. Why: nothing asks for it, and the stricter key closes the race of two desks adding a card; a later need is one migration.
78. **`BenefitProvider.maxCourtsAtOnce` is dropped** (Choice 59 "later"). Alternative: a card raises the court limit. Why: a card is only a claim until the desk verifies it, and the limit is an abuse cap decided before checkout; a self-declared claim must not raise it.
79. **Coverage is a settlement, not a discount line** (benefit-cards design §2.2). Alternative: a negative line. Why: the fee base stays the full price at the group rate (BKG-13) without a special case, the fingerprint stays, and undo needs no line reversal.
80. **The report's CSV carries no customer names.** Alternative: names, with a personal-data log entry per customer per export. Why: date, time and court identify a visit; a month's export would otherwise write hundreds of log rows.
81. **Anonymisation in place with a fixed label, `anonymisedAt` set with `deletedAt`.** Alternative: null names, or a tombstone table. Why: every reader of a name, the search function and the e-mail unique keep working with no change, and a CHECK refuses a half-done row.
82. **`lastActivityAt` holds only what bookings cannot say** (last sign-in here, the source's last visit); activity is otherwise derived. Alternative: maintain it on every booking write. Why: Choice 57 stands, and import needs the column anyway.
83. **A deactivated staff membership keeps the account as a nameless anchor.** Alternative: `StaffMember.userAccountId` nullable. Why: every staff history read stays valid with no null handling; a stripped row holds no personal data.
84. **The copy is a direct download, never a stored `Document`.** Alternative: a job with a link. Why: no second copy to retain or erase; `DocumentKind.data_export` stays unused.
85. **`CustomerErasure` audit entries are the erasure log a restore re-applies.** Alternative: a new table. Why: the table is append-only and already survives a restore.
86. **The audit log screen reads three append-only sources through one query, with no fourth table.** Alternative: mirror booking events and views into `AuditLogEntry`. Why: three writers would have to be changed for no new information, and a mirror can drift.
87. **Staff entries hold role and permission values, never names or e-mails.** Why: the log is append-only, and a former employee's erasure (Choice 83) must leave nothing behind.
88. **A hold whose page went away is shortened, with the original expiry kept beside it.** Alternative: a separate "leaving since" mark every reader of a hold must check, or a browser service worker that sends the release later. Why: every reader already treats a stale hold as free, so only the return path and the sweep know the column; the browser holds no token and needs no worker.
89. **Order-account entries carry `bookingId`, allocated once at posting.** Alternative: re-walk §18.5 at each read. Why: a move or a sibling cancel must not re-attribute history.
90. **System accounts carry no version check.** Alternative: ADR-0005 for all. Why: one centre's parallel payments would conflict on `revenue`.
91. **`Payment` plus `PaymentPart`, not `Payment → one due part`.** Alternative: one payment row per part. Why: one Comgate transaction or one cash sum spans orders, and `(provider, transaction)` must stay unique.
92. **`OrderDuePart.amountMinor` is the plan; the ledger is what is owed.** Alternative: rewrite parts on a cancel. Why: Choice 61's re-plan stays simple and §18.5's write-down has one home.
93. **`RefundStatus.accepted` and `needs_check`.** Alternative: the approved `succeeded`. Why: Comgate reports only that it accepted a request and has no refund status API; the name must not claim more, and an unknown outcome needs a person.
94. **An issued invoice keeps its buyer until `retainUntil`; a receipt holds none.** Replaces "the name is anonymised". GDPR §2.7 point 3.
95. **`LedgerTransaction.actorStaffId`, never a customer's account.** Why: no erasure step on an append-only table.
96. **`OrderStatus.settled` is not written.** Why: no stored "paid" beside a ledger.
97. **Refund reason is a code; free text only on the mutable row.** Why: nothing personal in append-only rows (ADR-0063).
98. **Spending credit is a `Payment` with `Tender.credit`.** Alternative: a bare `credit_spend` transaction. Why: parts, allocation, replay, receipt, refund walk and daily line already exist per `Payment`.
99. **A top-up and a payout are orders with no booking.** Alternative: direct ledger postings. Why: Choice 4; the document, the refund and the daily line follow without a second path.
100. **A live gateway payment reserves credit by a column.** Alternative: post at prepare and reverse on every exit. Why: a reservation that lapses by itself has no exit to forget.
101. **One expiry date per customer, from a composite anchor, only after a sent warning.** Alternative: lots per top-up. Why: the spec's rule runs from the last visit; lots would add allocation and nothing a customer asked for.
102. **`Refund` carries a payout as `reason: credit_payout`, `paymentId` null.** Alternative: a new table. Why: the credit note, the drawer and the audit already read `Refund`.
103. **Redeeming a voucher is a `Payment` with `Tender.voucher`.** Alternative: a bare `voucher_redeem` transaction. Why: the reasons of Choice 98, and a receipt at redemption is the safe default for VAT.
104. **A live gateway payment reserves voucher value and uses by columns.** Alternative: no reservation, and a whole refund on a shortfall. Why: the reasons of Choice 100; refusing after the money moved is the worst moment.
105. **`PassUse.actorStaffId`, not `actorAccountId`.** Why: as Choice 95, no erasure step on an append-only table.
106. **A voucher's code is born with its PDF.** Alternative: generate in the sale's transaction and hold it in a column until rendered. Why: Choice 12 keeps; the code is never at rest in a column, and a rendering failure has nothing to clean up.
107. **`validityMonths` or `validUntilDate`, replacing `validityDays`.** Why: the drawn dropdown is in months and "do data"; a sum of days cannot state "6 months from the sale".
108. **`CodeAttempt` holds failures, no `kind`.** Why: one field takes both kinds.
109. **Sale lines are `product` lines outside `TOTAL_LINE_KINDS`, and `discount` is inside.** Why: a booking's total is its own lines; a product line has no booking.
110. **`bookable` lands now, as approved.**
111. **A holding references `OrderLine.uid`, and `PassAllowance` has a uuid key.** Alternative: the integer keys first drawn. Why: a restore re-keys every sequence-backed primary key, so no foreign key may point at one (snapshot invariant 2); `OrderLine.id` stays, because its order is what lines are read in.
112. **`PassUse.clientRequestId`, unique per centre, for a desk draw and an adjustment.** Alternative: read a replay from the audit values. Why: a free-time pass posts nothing, so no ledger row can hold the key, and `Payment`'s replay key is the same shape. A use from a booking leaves it null: the booking and the order's lock already make that exactly-once.
113. **`Refund.testCreditVoidedAt`, stamped when the switch to live voids credit a test payment's refund left.** Alternative: read it from the entries, which would need every void to name its refund. Why: credit is one sum, so the stamp is what keeps a live, test, live switch from voiding the same refund twice. It sits beside `Payment.testCreditVoidedAt`, which now also marks a test payment the switch took back from a court or a debt.
114. **`PaymentGatewayAccount.wentLiveAt`: going live is one-way, and this is the one fact that says it happened.** Alternative: derive it from any row with `testMode` false, which an archived row from before this rule would also answer, leaving a centre on test that reads as gone live. Why: a disconnect or another merchant must not bring test mode back, so the fact has to outlive the active row: a new account copies the time, and a CHECK keeps a row that went live from reading as test.
115. **`CentreStatus.prelive`.** Alternative: go active unannounced. Why: every job already filters on `active`, and staff must see their data before customers or mail.
116. **Open positions in the ledger, the past in `ImportedPayment`.** Alternative: post the past. Why: no millions of entries, and nothing past can reach a refund walk or the daily summary.
117. **Tombstones beside `ExternalRef`.** Alternative: keep refs on anonymised targets. Why: a source id identifies a person, and GDPR §7.4 requires its removal.
118. **No strikes on imported events.** Amends Choice 15. Why: rules a customer never agreed to here should not count against them (XC-26's spirit), and the old system's counts are unknowable.
119. **`ImportBatch.startedByAccountId` is nullable, set to null when the account is removed.** Alternative: required with a restricting key, as the design's diagram reads. Why: the batch outlives its operator, and a restricting key would make that person's own erasure fail at its last step; `supportGrantId` still records who was let in.
120. **`CentreSettings.creditExpiryChangedAt`: when the expiry rule last changed.** A rule changed and changed back gives the same date, so a warning sent before it must prove nothing (credit design §2.8, Credit plan's running notes). Alternatives: `updatedAt`, which any settings edit moves, so every edit would give every warned customer another 30 days; the audit log, which a money job would then have to read and which has its own retention. Why: one column, read with the rules.
121. **A chosen start lives on what was sold, not on a table of its own.** `Product.startChoice` and `Product.startChoiceDays` are the admin's setting (CHECK `product_start_choice`: never on a voucher or beside a fixed end); the day itself is `Pass.validFrom` or `Membership.startsOn`, frozen until `PAID` in `Payment.checkoutSnapshot.soldTerms`. Alternative: a separate start column on the holding. Why: those columns already say when a holding starts, and everything that reads them keeps working.
122. **A preset names the sport, never the activity.** `name` stays the display text. Alternative: derive the name from the preset. Why: everything already reads `name`.
123. **The racket flag of a preset is in code.** Alternative: a column on every row. Why: one truth; rows carry only `customRacket`.
124. **A surface name sits beside `other`.** Alternative: per-centre surface rows. Why: pricing, filters and fingerprints read the enum and need not change.
125. **Old names matched once, by exact normalised alias; `name` untouched; doubtful stays custom.** Alternative: fuzzy matching in the migration. Why: a wrong guess is worse than a generic icon.
126. **`ExternalRef` is found by `entityId`, not by type and id.** Alternative: the index with `entityType` the design names. Why: a tenant's policy runs first, and `enum_eq` isn't leakproof, so under RLS the type can't be an index condition and that key read every ref of the centre (67 ms at 500 000 refs, against 0.14 ms), on the card and on every erasure.
127. **Module flags are columns on `Centre`.** Alternative: a 1:1 table or a row per module. Why: the resolver reads this row first anyway, and defaults make existing centres all-on with no backfill.
128. **An entry with no booking is an `Attendance`.** Alternative: a new table. Why: XC-25 kept `bookingId` nullable for it, and the copy and erasure already cover the table.
129. **The entry token is per customer, not per pass.** Alternative: one per pass. Why: reception picks what to take, and a membership has nothing to draw.
130. **An entry references `PassUse.uid`, not `PassUse.id`.** Alternative: a foreign key on the bigint `id`, as the centre modules design first drew it. Why: a restore re-keys sequence keys, so nothing may reference one (snapshot invariant 2, as `OrderLine.uid`).
131. **The source's last visit is stored apart, as `CustomerProfile.importedLastVisitAt`.** Alternative: read the staff list's last visit from `lastActivityAt`. Why: a sign-in overwrites `lastActivityAt` and is no visit, so the imported visit would vanish or a sign-in would show as one; the list shows the later of this and the bookings' last visit, and Choice 57 stands for everything after the import.
132. **The top-up rule before booking online is two columns and a start on `CentreSettings`, read from the ledger.** Alternative: a flag on `CustomerProfile` set when the rule is first met. Why: what a customer has topped up is already the sum of their `credit_top_up` postings, and whether they had a booking is already in `Booking`; `topUpRuleSince` alone tells an existing customer (a booking before it) from a new one, so nothing is written on a top-up or a booking.
133. **Trial centres are ordinary tenants with `kind = trial`; the only extra state is platform-level (`TrialSignup`, `UserAccount.trialCentreId`).** Alternative: a separate trial schema or database. Why: RLS, the catalog-driven exports and every guard already isolate a centre, so a trial needs no second mechanism; the purge alone may delete append-only history, through `app_trial_purge_append_only`, and only for a trial past expiry and grace (PLT-5, trial design §4.3). No ERD entity is removed.

## Notes for implementation

- **RLS:** every tenant table gets `ENABLE` + `FORCE ROW LEVEL SECURITY` with one policy, `centre_id = current_setting('app.centre_id')::uuid`, for both USING and WITH CHECK. The api connects as a non-owner role. Cross-centre jobs loop per centre and run `SET LOCAL app.centre_id` each time. Only the platform module uses a BYPASSRLS role, for `centre`, `identity_user_account`, per-centre export/restore and loading import staging; staging is read by `bts_import`. `@@unique([centreId, id])` on every tenant model backs the composite FKs. All of this is in the first migrations (ARC-5).
- **XC-7:** hand-SQL `btree_gist` + `EXCLUDE USING gist (resource_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status NOT IN ('cancelled','expired') AND origin <> 'imported_history' AND deleted_at IS NULL)`.
  - Insert and move paths first expire stale holds in the same transaction.
  - A constraint violation (23P01) answers 409.
  - A second exclusion constraint stops published PriceLists for the same activity and filter from overlapping on `daterange`.
- **Other hand-SQL:**
  - Partial uniques: one default group per centre; one `self` Person per profile; `emailNormalized` unique per centre among unmerged profiles; one active gateway account per provider; one ledger account per owner.
  - CHECK constraints: Product kind columns; ledger account owner per kind; `cardsUsed <= cardsDeclared`; every window has start before end.
  - Triggers: imported-history bookings cannot be changed; `NumberSeries.nextNumber` only goes up (a decrease only with a higher `year`); `BillingDocument` is immutable (`documentId`, `renderedAt` set once; after `retainUntil`, `buyer` and `documentId` may go to null). Only a platform restore passes the last two.
  - Payments: RLS on all eleven tables; `bts_app` has no UPDATE or DELETE on `payment_part`, no DELETE on `payment`, `payment_refund`, `billing_document`, `payment_gateway_event`, `ledger_account`, and updates `billing_document` by column. Partial uniques: one active gateway account per `(centre, provider)`; one system account per `(centre, kind)`; one account per owner; one live payment per `held_order_id`; one receipt and one invoice per `payment_id`; one credit note per `refund_id`; `clientRequestId` per centre (with the tender on `payment`). CHECKs: account owner per kind; `ledger_entry.amount_minor <> 0`; `amount_minor > 0` on money rows; `tender = 'gateway'` iff `provider` and `gateway_account_id` are set.
  - Products: RLS on all eleven tables. `bts_app` has no UPDATE or DELETE on `product_pass_use`, and on `product_discount_code_redemption` only moves `customer_profile_id` for a merge; no DELETE on `product`, `product_pass`, `product_pass_allowance`, `product_membership`, `product_gift_voucher`, `product_discount_code`, `pricing_discount_rule`; updates `product_gift_voucher` by column. Partial uniques: one account per pass and per voucher; `code_hash` per centre when set. Triggers: `product_pass_allowance_not_overdrawn` (deferred), `product_gift_voucher_code_once`; only a platform restore passes them. CHECKs: each product kind's columns; `tender = 'voucher'` iff `gift_voucher_id` is set; reservations only on a gateway payment, each pair set together; `delta <> 0`; percent at most 10000. `citext` is installed for discount codes.
  - Search: `pg_trgm` + `unaccent` indexes on Person names, plus `phoneE164`, `emailNormalized` and customer number (CUS-1).
- **Ledger:** double entry, amounts `BigInt`, debit positive, written in the same database transaction as the cause. Deferred triggers refuse a transaction that does not sum to zero and a `customer_credit`, `gift_voucher` or `pass` account whose sum goes above 0; `bts_app` has no UPDATE or DELETE on `ledger_transaction` or `ledger_entry`, and `bts_platform` keeps its rights because a restore brings orders and ledger back as one unit. Only owner accounts bump `ledger_account.version` with an optimistic check (P2025 → 409), which also serialises the BKG-7 deposit. Every balance (credit, order outstanding, due part, voucher, pass uses) is a view or query, never a column. PassAllowance and DiscountCode use the same optimistic `version`.
- **XC-25 and XC-26 mechanics:**
  - XC-25: the booker is on Booking and attendees go through BookingParticipant → Person; attendance is per person per day; orders can have N due parts; cancellation tiers take any unit; DiscountRule results are snapshotted as `discount` lines; Documents carry sensitivity, encryption, retention and logged access. P4 adds rows and enum values, not columns.
  - XC-26: editing a used PriceList or CancellationPolicy inserts a superseding row with its children and closes the old one. Group validity changes apply to new members unless the admin explicitly applies them to existing members, after seeing the impact count. Every config write is audited with old and new values.
- **Money, time, exactly-once:**
  - Amounts are minor-unit `Int` (LedgerEntry `BigInt`), and transactional rows carry a currency equal to the centre's.
  - Instants are `Timestamptz`; `date`/`time` config is read in `centre.timezone`.
  - Gateway events are deduplicated by `(provider, provider_event_key)` and payments by `(provider, provider_transaction_id)`.
  - Numbers come from an atomic `UPDATE … RETURNING`.
  - The outbox `dedupe_key` makes e-mails idempotent.
- **Import, staging then commit:**
  - Raw source files load into `import_staging.*` tables (a separate schema outside the ERD, every row tagged with `centre_id` and `batch_id`).
  - Normalisation (`phoneE164`, `emailNormalized`, status mapping, unit conversion) and validation run there, with duplicate detection on normalised contacts.
  - A dry run then writes the report Document: counts per type; conflicts such as overlapping future bookings, unknown statuses and duplicate e-mails; balances to be opened. Nothing touches live tables.
  - Commit first takes a per-centre XC-6 export snapshot, then writes as the `import` actor with `SET LOCAL app.centre_id`, under the `bts_import` role, no BYPASSRLS, in dependency order:
    1. config (activities, resources, groups, products; price lists as drafts)
    2. profiles, persons, consents
    3. group memberships
    4. passes, memberships, vouchers
    5. orders and bookings (past → `imported_history`, future → `imported`)
    6. opening-balance ledger transactions and opening pass uses
    7. billing documents, then the number-series start numbers.
  - Commit always runs in resumable chunks per entity type; each chunk is idempotent through the `ExternalRef` upsert (checksum skips unchanged rows) and records progress in `ImportBatch.counts`. A failed batch is undone by restoring the snapshot.
- **Imported identity and GDPR:**
  - Passwords are never imported. Imported profiles have `userAccountId = null` and are claimed by sign-up with the same verified e-mail (Keycloak `email_verified`). A phone match is only offered, and reception confirms it (Choice 16).
  - Imported consents keep their source and original date.
  - Imported data follows the same retention: `lastActivityAt` comes from the source, accounting documents get their legal `retainUntil`, and the staging rows and the import report are deleted after commit plus a short window.
  - Staff accounts are not imported. Staff are invited fresh with 2FA (AUTH-4).
