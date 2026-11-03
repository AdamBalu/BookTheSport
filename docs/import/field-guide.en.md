# Import format: file guide

- An export is a folder holding `manifest.json` and one CSV per kind of data. Only `customers.csv` is required.
- CSV is UTF-8, comma-separated, with a header row using the column names in this guide. A column not listed here is refused.
- An empty cell means the value is absent.
- A file this version cannot load yet is read and totalled by the check, but no import runs with it.

## manifest.json

- `formatVersion`: Version of this format.
- `sourceLabel`: Name of the old system.
- `exportedAt`: When the export was made.
- `cutoverAt`: The moment of the move. It splits past and future bookings.
- `defaultVatBp`: VAT for rows that have none, in hundredths of a percent.
- `actingStaffMemberId`: Who at the centre approved the import, by their id here.
- `fullExport`: Is it a full export? Only then a missing row counts as deleted.

### controlTotals: figures read from the old system itself, optional

- `customers`: Number of customers.
- `futureBookings`: Number of future bookings.
- `activePasses`: Number of active passes.
- `totalCredit`: Total credit.
- `totalDebts`: Total debts.
- `remainingVoucherValue`: Remaining voucher value.

## centre_settings.csv

The centre's booking rules. One row. Optional file. A bad row stops the import.

Column | Type | Required | Description
--- | --- | --- | ---
`hold_minutes` | whole number 1 to 2147483647 | no | Minutes a booking waits for payment.
`late_cancel_limit_count` | whole number 0 to 2147483647 | no | Late cancellations after which a deposit applies.
`late_cancel_period_days` | whole number 1 to 2147483647 | no | Days over which late cancellations count.
`late_cancel_deposit` | amount with a dot, such as `1234.50` | no | The deposit.
`max_courts_at_once` | whole number 1 to 2147483647 | no | Courts bookable at once.
`check_in_mode` | one of `when_needed`, `off`, `everyone` | no | When reception checks a customer in.
`reminder_lead_hours` | whole number 1 to 2147483647 | no | Hours before the booking a reminder goes out.
`anonymise_after_months` | whole number 1 to 2147483647 | no | Months without a visit after which a profile is anonymised.

## company.csv

Company details on documents. One row. Optional file. A bad row stops the import.

Column | Type | Required | Description
--- | --- | --- | ---
`legal_name` | text up to 200 characters | yes | Legal name.
`ico` | text up to 100 characters | no | Company number.
`dic` | text up to 100 characters | no | VAT number.
`address_line_1` | text up to 200 characters | yes | First address line.
`address_line_2` | text up to 200 characters | no | Second address line.
`address_line_3` | text up to 200 characters | no | Third address line.
`country` | one of `CZ`, `SK` | yes | Country.
`vat_payer` | `true` or `false` | no | VAT payer.

## number_series.csv

Number series of documents. Optional file. A bad row stops the import.

Column | Type | Required | Description
--- | --- | --- | ---
`kind` | one of `receipt`, `invoice`, `credit_note` | yes | Kind of document.
`pattern` | text up to 100 characters | yes | Number pattern.
`year` | whole number 1 to 2147483647 | yes | Year of the series.
`start_number` | whole number 1 to 2147483647 | yes | First number of the series.

## activities.csv

Activities, such as tennis or squash. Optional file. A bad row stops the import.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`name` | text up to 100 characters | yes | Name.
`sort_order` | whole number 0 to 2147483647 | no | Position in lists.
`slot_minutes` | whole number 1 to 2147483647 | no | Length of the basic slot in minutes.
`min_minutes` | whole number 1 to 2147483647 | no | Shortest booking in minutes.
`max_minutes` | whole number 1 to 2147483647 | no | Longest booking in minutes.
`offered_minutes` | whole numbers 1 to 1440 separated by semicolons | no | Offered lengths separated by semicolons, such as 60;90.
`horizon_days` | whole number 1 to 2147483647 | no | Days ahead a booking can be made.
`pay_later_allowed` | `true` or `false` | no | Paying later is allowed.
`sport` | one of `squash`, `badminton`, `tennis`, `padel`, `table_tennis`, `pickleball`, `volleyball`, `beach_volleyball`, `nohejbal`, `basketball`, `football`, `floorball`, `handball`, `bowling`, `billiards`, `climbing`, `fitness`, `group_class`, `swimming`, `ice_skating`, `sauna`, `wellness`, `massage`, `kids_club`, `custom` | no | The sport preset, such as squash. Empty means a guess from the name, custom means a sport of your own.
`racket` | `true` or `false` | no | A racket sport, for a custom sport only.

## resources.csv

Courts and other places. A court with several activities has several rows with one id. Optional file. A bad row stops the import. One id may span several rows.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`name` | text up to 100 characters | yes | Name.
`activity_id` | id from `activities` | yes | Activity id from activities.
`sort_order` | whole number 0 to 2147483647 | no | Position in lists.
`surface` | text up to 40 characters | no | The surface: a key such as clay, a Czech name such as antuka, or text of your own.
`surface_name` | text up to 40 characters | no | The surface's name, for surface other only.
`indoor` | `true` or `false` | no | Indoor.
`floodlights` | `true` or `false` | no | Has floodlights.
`season_start` | whole number 101 to 1231 | no | Start of the season as a number, 1 March is 301.
`season_end` | whole number 101 to 1231 | no | End of the season as a number, 31 October is 1031.

## add_ons.csv

Add-ons to a booking. Optional file. A bad row may be skipped once you confirm it.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`activity_id` | id from `activities` | yes | Activity id from activities.
`name` | text up to 100 characters | yes | Name.
`price` | amount with a dot, such as `1234.50` | yes | Price.
`currency` | currency code | no | Currency. When filled in, it must be the centre's.
`unit` | one of `per_booking`, `per_hour` | yes | What it is charged per.
`online_enabled` | `true` or `false` | no | Offered online.
`sort_order` | whole number 0 to 2147483647 | no | Position in lists.
`vat_bp` | whole number 0 to 10000 | no | VAT in hundredths of a percent, 21% is 2100.

## opening_hours.csv

Opening hours. One schedule has a row per open block, with one id. Optional file. A bad row may be skipped once you confirm it. One id may span several rows.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`resource_id` | id from `resources` | no | Court id. Empty means the whole centre.
`valid_from` | date `YYYY-MM-DD` | yes | Valid from.
`weekday` | whole number 1 to 7 | yes | Day of the week, Monday is 1.
`opens_at` | time `HH:mm` | yes | Opens.
`closes_at` | time `HH:mm` | yes | Closes, 24:00 at the latest.

## opening_exceptions.csv

Public holidays and days with other hours. Optional file. A bad row may be skipped once you confirm it.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`resource_id` | id from `resources` | no | Court id. Empty means the whole centre.
`kind` | one of `public_holiday`, `closed_day`, `changed_hours` | yes | Kind of exception.
`date_from` | date `YYYY-MM-DD` | yes | First day.
`date_to` | date `YYYY-MM-DD` | yes | Last day.
`opens_at` | time `HH:mm` | no | Opens, for changed hours only.
`closes_at` | time `HH:mm` | no | Closes, for changed hours only.
`reason` | text up to 500 characters | yes | Reason.

## closures.csv

Closures of courts. Optional file. A bad row may be skipped once you confirm it.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`resource_id` | id from `resources` | yes | Court id.
`starts_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | yes | Start.
`ends_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | yes | End.
`reason_kind` | one of `repair`, `tournament`, `other` | yes | Kind of reason.
`reason` | text up to 500 characters | yes | Reason.

## customer_groups.csv

Customer groups for prices. Optional file. A bad row stops the import.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`name` | text up to 100 characters | yes | Name.
`sort_order` | whole number 0 to 2147483647 | no | Position in lists.
`join_rule` | one of `automatic`, `manual`, `desk_verified`, `membership` | no | How someone becomes a member.
`validity_kind` | one of `permanent`, `until_date`, `yearly`, `months`, `document` | no | How long membership lasts.
`valid_until_date` | date `YYYY-MM-DD` | no | Valid until this day, for until_date.
`valid_until_month_day` | whole number 101 to 1231 | no | Yearly end as a number, for yearly.
`validity_months` | whole number 1 to 2147483647 | no | Number of months, for months.
`pay_later_allowed` | `true` or `false` | no | Paying later is allowed.
`max_courts_at_once` | whole number 1 to 2147483647 | no | Courts the group can book at once.

## price_lists.csv

Price lists. A list has a row per price or surcharge, with one id, and lands as a draft. Optional file. A bad row may be skipped once you confirm it. One id may span several rows.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`activity_id` | id from `activities` | yes | Activity id from activities.
`name` | text up to 100 characters | yes | Name.
`valid_from` | date `YYYY-MM-DD` | yes | Valid from.
`valid_to` | date `YYYY-MM-DD` | no | Valid to.
`unit` | one of `per_hour`, `per_slot` | yes | What the price is per.
`vat_bp` | whole number 0 to 10000 | yes | VAT in hundredths of a percent, 21% is 2100.
`line_kind` | one of `price`, `surcharge` | yes | A price or a surcharge.
`weekdays` | whole numbers 1 to 7 separated by semicolons | no | Days of the week separated by semicolons, Monday is 1.
`public_holiday` | `true` or `false` | no | Applies on public holidays.
`from_time` | time `HH:mm` | yes | From.
`to_time` | time `HH:mm` | yes | To.
`group_id` | id from `customer_groups` | no | Group id, for a price only.
`amount` | amount with a dot, such as `1234.50` | yes | Amount.
`currency` | currency code | no | Currency. When filled in, it must be the centre's.
`surcharge_name` | text up to 100 characters | no | Name, for a surcharge only.
`surcharge_unit` | one of `per_booking`, `per_hour` | no | What it is charged per, for a surcharge only.

## benefit_providers.csv

Benefit cards. A card for several activities has several rows with one id. Optional file. A bad row stops the import. One id may span several rows.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`name` | text up to 100 characters | yes | Name.
`mark` | text up to 100 characters | yes | Short mark.
`activity_id` | id from `activities` | yes | Activity id from activities.
`minutes_per_card` | whole number 1 to 2147483647 | yes | Minutes one card covers.

## products.csv

Passes, memberships and gift vouchers on offer. A pass for several activities has several rows with one id. Optional file. A bad row stops the import. One id may span several rows.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`kind` | one of `pass`, `membership`, `gift_voucher` | yes | Kind.
`name` | text up to 100 characters | yes | Name.
`price` | amount with a dot, such as `1234.50` | yes | Price.
`currency` | currency code | no | Currency. When filled in, it must be the centre's.
`vat_bp` | whole number 0 to 10000 | no | VAT in hundredths of a percent, 21% is 2100. A voucher has 0.
`validity_months` | whole number 1 to 2147483647 | no | Validity in months: 1, 3, 6 or 12. Not for a membership.
`valid_until_date` | date `YYYY-MM-DD` | no | Or valid until this day.
`period_months` | whole number 1 to 2147483647 | no | Length of a membership in months.
`group_id` | id from `customer_groups` | no | The group a membership grants.
`horizon_days` | whole number 1 to 2147483647 | no | How many days ahead a member can book.
`free_activity_id` | id from `activities` | no | The activity of a membership's free hours.
`free_minutes_per_period` | whole number 1 to 2147483647 | no | Free minutes per membership period.
`activity_id` | id from `activities` | no | The activity of a pass.
`uses` | whole number 1 to 2147483647 | no | How many uses for that activity.
`minutes_per_use` | whole number 1 to 2147483647 | no | Minutes per use. Empty: the activity's shortest length.

## discount_codes.csv

Discount codes with their remaining uses. Optional file. A bad row may be skipped once you confirm it.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`code` | text up to 200 characters | yes | The code.
`percent_bp` | whole number 0 to 10000 | no | Discount in hundredths of a percent.
`amount` | amount with a dot, such as `1234.50` | no | Discount in money.
`currency` | currency code | no | Currency. When filled in, it must be the centre's.
`activity_id` | id from `activities` | no | For this activity only.
`valid_from` | date `YYYY-MM-DD` | no | Valid from.
`valid_to` | date `YYYY-MM-DD` | no | Valid to.
`uses_remaining` | whole number 0 to 2147483647 | no | Uses remaining.
`uses_per_customer` | whole number 1 to 2147483647 | no | How many times per customer.

## customers.csv

Customers. The only required file. Required file. A bad row stops the import.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`first_name` | text up to 100 characters | no | First name.
`last_name` | text up to 100 characters | no | Last name. A one-word name goes here.
`email` | text up to 254 characters | no | E-mail. A customer claims the profile with it at sign-up.
`phone` | text up to 50 characters | no | Phone.
`language` | one of `cs`, `en` | no | Language.
`customer_number` | text up to 100 characters | no | Customer number. An empty one takes the next free number.
`date_of_birth` | date `YYYY-MM-DD` | no | Date of birth.
`created_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | no | When the profile was created.
`last_visit_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | no | Last visit.
`blocked_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | no | When it was blocked.
`block_reason` | text up to 500 characters | no | Reason for the block.
`anonymised_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | no | When it was anonymised. Such a row needs no name.

## persons.csv

Further people on a profile, such as children. Optional file. A bad row stops the import. This version cannot load it yet.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`customer_id` | id from `customers` | yes | Customer id from customers.
`first_name` | text up to 100 characters | yes | First name.
`last_name` | text up to 100 characters | yes | Last name.
`date_of_birth` | date `YYYY-MM-DD` | no | Date of birth.

## consents.csv

Consents. One with no date does not move. Optional file. A bad row may be skipped once you confirm it.

Column | Type | Required | Description
--- | --- | --- | ---
`customer_id` | id from `customers` | yes | Customer id from customers.
`kind` | one of `terms`, `privacy`, `marketing` | yes | Kind of consent.
`granted` | `true` or `false` | yes | Granted or withdrawn.
`given_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | no | When it was granted or withdrawn.

## customer_notes.csv

Notes on customers. A long one is split into parts. Optional file. A bad row may be skipped once you confirm it.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`customer_id` | id from `customers` | yes | Customer id from customers.
`text` | text up to 10000 characters | yes | The note.
`created_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | no | When it was written.

## group_memberships.csv

Who belongs to which group. Optional file. A bad row stops the import.

Column | Type | Required | Description
--- | --- | --- | ---
`customer_id` | id from `customers` | yes | Customer id from customers.
`group_id` | id from `customer_groups` | yes | Group id.
`valid_from` | date `YYYY-MM-DD` | yes | Valid from.
`valid_until` | date `YYYY-MM-DD` | no | Valid until. Empty means permanent.

## passes.csv

Customers' passes. A pass for several activities has several rows with one id. Optional file. A bad row stops the import. One id may span several rows.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`product_id` | id from `products` | yes | Product id from products.
`customer_id` | id from `customers` | yes | Customer id from customers.
`activity_id` | id from `activities` | yes | Activity id from activities.
`valid_from` | date `YYYY-MM-DD` | yes | Valid from.
`valid_until` | date `YYYY-MM-DD` | no | Valid until.
`uses_total` | whole number 1 to 2147483647 | no | Uses it had.
`uses_remaining` | whole number 0 to 2147483647 | yes | Uses remaining.
`minutes_per_use` | whole number 1 to 2147483647 | no | Minutes per use.
`value_per_use` | amount with a dot, such as `1234.50` | no | Value of one use.
`currency` | currency code | no | Currency. When filled in, it must be the centre's.

## memberships.csv

Customers' memberships. Optional file. A bad row stops the import.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`product_id` | id from `products` | yes | Product id from products.
`customer_id` | id from `customers` | yes | Customer id from customers.
`valid_from` | date `YYYY-MM-DD` | yes | Valid from.
`valid_until` | date `YYYY-MM-DD` | yes | Valid until.

## gift_vouchers.csv

Gift vouchers. The code is secret: we keep only its hash and last four characters. Without spaces and dashes it needs at least 6 characters; one shorter than 16 moves with a warning. Optional file. A bad row stops the import.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`product_id` | id from `products` | yes | Product id from products.
`code` | text up to 200 characters | yes | The voucher code.
`face_value` | amount with a dot, such as `1234.50` | yes | Face value.
`remaining_value` | amount with a dot, such as `1234.50` | yes | Remaining value.
`currency` | currency code | no | Currency. When filled in, it must be the centre's.
`valid_until` | date `YYYY-MM-DD` | no | Valid until.

## bookings.csv

Bookings, past and future. Every future one must load. Optional file. A bad row of a future booking stops the import, a past one may be skipped.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`order_id` | text up to 200 characters | no | Order id, when several belong together.
`customer_id` | id from `customers` | yes | Customer id from customers.
`resource_id` | id from `resources` | yes | Court id.
`activity_id` | id from `activities` | yes | Activity id from activities.
`starts_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | yes | Start.
`ends_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | yes | End.
`status` | one of `played`, `upcoming`, `cancelled`, `no_show`, `on_hold` | yes | Status. on_hold is a booking waiting for payment, which does not move.
`channel` | one of `online`, `desk` | no | Where it was made.
`amount` | amount with a dot, such as `1234.50` | yes | Price.
`paid_amount` | amount with a dot, such as `1234.50` | for status upcoming | How much is paid. Required for upcoming.
`currency` | currency code | no | Currency. When filled in, it must be the centre's.
`vat_bp` | whole number 0 to 10000 | no | VAT in hundredths of a percent, 21% is 2100.
`label` | text up to 200 characters | no | Label on the order.
`created_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | no | When it was made.
`benefit_provider_id` | id from `benefit_providers` | no | Benefit card id.
`benefit_cards` | whole number 1 to 2147483647 | no | Cards declared.
`benefit_cards_used` | whole number 0 to 2147483647 | no | Cards used.

## booking_participants.csv

Further participants of a booking. Optional file. A bad row stops the import. This version cannot load it yet.

Column | Type | Required | Description
--- | --- | --- | ---
`booking_id` | id from `bookings` | yes | Booking id.
`person_id` | id from `persons` | yes | Person id.

## due_parts.csv

Instalments of an order. Optional file. A bad row stops the import. This version cannot load it yet.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`order_id` | text up to 200 characters | yes | Order id.
`amount` | amount with a dot, such as `1234.50` | yes | Amount.
`currency` | currency code | no | Currency. When filled in, it must be the centre's.
`due_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | yes | Due.

## visits.csv

Visits. Optional file. A bad row may be skipped once you confirm it.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`customer_id` | id from `customers` | yes | Customer id from customers.
`booking_id` | id from `bookings` | no | Booking id.
`day` | date `YYYY-MM-DD` | yes | Day of the visit.
`checked_in_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | no | Time of arrival.

## debts.csv

What customers owe. Optional file. A bad row stops the import.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`customer_id` | id from `customers` | yes | Customer id from customers.
`booking_id` | id from `bookings` | no | Id of the booking it belongs to.
`amount` | amount with a dot, such as `1234.50` | yes | Amount.
`currency` | currency code | no | Currency. When filled in, it must be the centre's.
`due_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | yes | Due.
`kind` | one of `charge`, `fee` | yes | A charge or a fee.
`label` | text up to 200 characters | no | Label.

## credit_balances.csv

Customers' credit at the move. Optional file. A bad row stops the import.

Column | Type | Required | Description
--- | --- | --- | ---
`customer_id` | id from `customers` | yes | Customer id from customers.
`balance` | amount with a dot, such as `1234.50` | yes | Balance. A debt belongs in debts.
`currency` | currency code | no | Currency. When filled in, it must be the centre's.
`as_of` | date `YYYY-MM-DD` | yes | As of.

## past_payments.csv

Past payments, read-only. A row points at an order or a booking. Optional file. A bad row may be skipped once you confirm it.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`customer_id` | id from `customers` | yes | Customer id from customers.
`order_id` | text up to 200 characters | no | Order id.
`booking_id` | id from `bookings` | no | Booking id.
`paid_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | yes | When.
`amount` | amount with a dot, such as `1234.50` | yes | Amount. A refund is negative.
`currency` | currency code | no | Currency. When filled in, it must be the centre's.
`method_label` | text up to 200 characters | no | Payment method.
`reference` | text up to 200 characters | no | Payment reference.

## billing_documents.csv

Issued documents. The PDFs go in the billing_pdfs folder. Optional file. A bad row may be skipped once you confirm it.

Column | Type | Required | Description
--- | --- | --- | ---
`id` | text up to 200 characters | yes | The row's id in your system.
`number` | text up to 100 characters | yes | Document number.
`kind` | one of `receipt`, `invoice`, `credit_note` | yes | Kind of document.
`customer_id` | id from `customers` | no | Customer id.
`order_id` | text up to 200 characters | no | Order id.
`total` | amount with a dot, such as `1234.50` | yes | Total.
`currency` | currency code | no | Currency. When filled in, it must be the centre's.
`issued_at` | ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm` | yes | Issued.
`pdf_file` | file name with no path | no | File name in the billing_pdfs folder, at most 20 MB.
