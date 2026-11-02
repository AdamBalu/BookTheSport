# BookTheSport — Product specification

- **Status:** Draft 1, generated 2026-10-29 by `/generate-spec-from-materials` from the owner's handoff and a brainstorming session with the owner.
- **Owner:** Adam Balušeskul.
- **Decision markers:** a line marked **(owner)** was decided by the owner in the session. A line marked **(call)** is a call made by the spec author after the owner delegated the remaining decisions ("decide the rest on your own"); every **(call)** can be overruled by the owner. Unmarked lines come from the handoff.
- **Phase markers:** every requirement carries the roadmap phase that delivers it, e.g. `P1`. Version 1 = phases P0–P3 (§9).

## 1. Overview

### 1.1 What this is

BookTheSport is a booking and management system for sports and leisure centres: courts, fitness, wellness, kids' clubs and camps. It runs as one shared system (multi-tenant SaaS) for many centres at once; each centre is a tenant with its own data and its own look.

Many reservation systems used in Czechia and Slovakia are dated. The long-term target is feature parity with CLUBSPIRE, the market's established system, built feature by feature and then beaten on design, on phones, and on how fast a new centre gets started.

### 1.2 Version 1

**Version 1 is a sellable product for centres that need no hardware:** padel, squash, tennis and badminton clubs, smaller halls and outdoor courts. It covers:

- online booking with online payment, paid upfront by default;
- credit (a prepaid balance), passes, memberships and vouchers;
- MultiSport and similar benefit cards **(owner)**;
- student pricing with student status verified at the desk **(owner)**;
- QR check-in on a tablet or phone at reception;
- each centre in its own look: logo and brand colours on one shared base design (ADR-0002).

### 1.3 What success looks like (owner)

- A customer books and pays a court online in a minute, without calling anyone.
- **Reception does as little as possible.** What remains at the desk is exceptional work: payments the system cannot take (cash, the bank's card terminal), walk-ins, check-in, verifying student cards and benefit cards, and exceptions such as cancellations and no-shows. Each of those takes seconds.
- Finding any customer is instant, by any detail reception has at hand. The customer card shows everything reception might check: student status, balance, passes, today's bookings, what is unpaid.
- Staff see at a glance who has which court, with the customer's details on hover.

### 1.4 Non-goals for version 1

- Hardware: turnstiles, door controllers, card readers, court lighting control, receipt printers, the till and the warehouse (phases P5–P6).
- Skin families (Clean / Sport / Handmade / Premium); one base design only (ADR-0002).
- Native mobile apps (P7). Version 1 is a responsive web app.
- A separate deployment per big chain. Not prepared for now.

### 1.5 Anti-goals

These make the product a failure even if it technically works:

- One centre ever seeing another centre's data.
- A double booking of the same court, under any load.
- A price, an availability answer or a permission decided anywhere but the api.
- A balance that can be edited as a number instead of written as ledger entries.
- Card details touching our servers.
- Reception needing more clicks than in the system the centre used before.
- Copying CLUBSPIRE's code, texts, screens or brand, scraping or reverse-engineering its app, or getting around its bot protection. Research comes only from public pages, case studies, search results and talking to centres.

## Sources

| File | Kind | Role |
|---|---|---|
| `docs/materials/booking-system-handoff.md` | requirements | requirements |

Additional inputs, recorded for provenance:

- **Owner session, 2026-10-29:** the decisions marked **(owner)**.
- **Public price list of Sprint Brno** (tennis and badminton hall), via its firmy.cz listing, read 2026-10-29. Confirms seasons, three time bands, surfaces as separate activities and the recurring-booking exclusion (PRC-10, PRC-11).
- **Public price pages of Centrum Viktoria** (centrumviktoria.cz: squash, badminton, padel, tenis & hřiště, beachvolejbal, bowling), read 2026-10-29. They shape the pricing model (§4.4) and the booking rules (§4.5) as an example of a real centre's rules. No text or UI is copied from them.
- **Public MultiSport partner terms and contracts, and public ISIC / GTS Alive pages**, read 2026-10-29 (§4.12, §4.13).

## 2. Users and roles

### 2.1 Roles

| Role | Who | Scope |
|---|---|---|
| Guest | Anyone on a centre's public pages, not signed in | One centre's public pages |
| Customer | A person with an account at a centre | Their own data and their family members' |
| Reception | Front-desk staff | One centre (or several, when assigned) |
| Centre admin | The centre's manager or owner | One centre |
| Platform admin | BookTheSport staff (the owner) | All centres; no access to customer personal data unless a support case grants it (§3.6) |
| Coach | Lesson and course coaches | Reserved for P4 |

### 2.2 Permission matrix

Legend: ✓ allowed · own = only their own records · — not allowed.

| Action | Guest | Customer | Reception | Centre admin | Platform admin |
|---|---|---|---|---|---|
| See availability and prices | ✓ | ✓ | ✓ | ✓ | — |
| Book and pay online | — | own | — | — | — |
| Book on someone's behalf, walk-ins | — | — | ✓ | ✓ | — |
| Cancel a booking | — | own, within the rules | ✓ | ✓ | — |
| Waive a cancellation fee | — | — | — | ✓ | — |
| Search customers, open the customer card | — | — | ✓ | ✓ | — |
| Record cash or terminal payments, top up credit at the desk | — | — | ✓ | ✓ | — |
| Refund money | — | — | — | ✓ (and staff granted the Refund permission) | — |
| Mark student status, record benefit cards | — | — | ✓ | ✓ | — |
| Check customers in | — | — | ✓ | ✓ | — |
| Manage resources, opening hours, prices, products | — | — | — | ✓ | — |
| Manage staff accounts and roles | — | — | — | ✓ | — |
| Export customer data | — | own (GDPR copy) | — | ✓ (and staff granted the Export permission) | — |
| Change the centre's look and settings | — | — | — | ✓ | — |
| Create, suspend, export or restore a centre | — | — | — | — | ✓ |

Refund and Export are separate grantable permissions, so a centre can give them to a trusted receptionist without making them admin **(call)**.

## 3. Cross-cutting rules (built in from day one)

These are expensive to add later and apply to every feature.

### 3.1 Tenancy

- **XC-1 (P0)** One deployment, one database, one web app, one identity provider for every centre. A new centre is data (a database row, settings, a logo, colours), never a new installation.
- **XC-2 (P0)** Centres never see each other's data. Every tenant-owned table carries `centre_id`, and **PostgreSQL row-level security enforces it**, not application code alone. The api sets the centre for each request inside its transaction (`SET LOCAL app.centre_id = …`), and policies compare against it.
- **XC-3 (P0)** **"Is this mine?" on every action.** A record is always looked up together with who is asking: the centre, the customer or the role. A record that belongs to someone else answers 404, the same as one that does not exist.
- **XC-4 (P0)** The centre is recognised by the address it is reached on: its own subdomain of the product domain, or the centre's own domain mapped to it. During development and testing it can also come from the path **(call)**.
- **XC-5 (P0)** No noisy neighbours: per-centre rate limits on the api, and performance watched per centre.
- **XC-6 (P0)** One centre on its own: a platform admin can export a single centre's data and restore it without touching other centres.

### 3.2 Bookings and money

- **XC-7 (P1)** **No double bookings, even under load.** The database refuses overlapping active bookings of the same resource with an exclusion constraint over the time range (`btree_gist`, `tstzrange(starts_at, ends_at)`, ignoring cancelled bookings). Application checks are a courtesy, never the guarantee.
- **XC-8 (P1)** Every price is calculated on the server. The client shows prices; it never computes or sends one that is trusted.
- **XC-9 (P2)** Payment gateway notifications are never trusted on their own and are processed exactly once, keyed by the provider's unique transaction or event id. Where the provider signs notifications, the signature is checked. Comgate does not sign them, so a Comgate notification is accepted only from Comgate's published IP addresses, with the merchant secret, and the payment status is then confirmed by calling Comgate's status API.
- **XC-10 (P2)** Credit, passes and vouchers are money. A balance is the sum of ledger entries written in the same transaction as the booking or payment that caused them, never a number that is overwritten.
- **XC-11 (P2)** Refunds only by roles holding the Refund permission, and every refund is logged with who, when, how much and why.
- **XC-12 (P1)** Unpaid bookings expire, so nobody can park every court without paying (§4.5).
- **XC-13 (P2)** Card details never touch our servers: payments use the gateway's hosted payment page or embedded fields.

### 3.3 Personal data

- **XC-14 (P0)** Keep only what is needed. Children's data and health notes (camps, P4) are the most sensitive and get the tightest access.
- **XC-15 (P0)** Staff sign in with two factors.
- **XC-16 (P1)** Every staff view and export of a customer's personal data is logged.
- **XC-17 (P1)** Customer data is deleted or anonymised on time (§4.15). Each centre signs a GDPR processing contract with the operator.

### 3.4 Secrets

- **XC-18 (P0)** No secret in code or in URLs. Each environment has a secret store. Per-centre keys, such as a centre's payment-gateway credentials, are stored encrypted and can be replaced.

### 3.5 Centre content

- **XC-19 (P0)** Everything a centre writes (names, descriptions, terms, notices) is always escaped. A centre never gets its own JavaScript. Custom CSS is a possible later paid extra, inside a fenced layer, and not part of version 1.

### 3.6 Platform support access

- **XC-20 (P1)** A platform admin sees a centre's configuration but no customer personal data by default. Access to customer data for a support case is granted by the centre admin for a limited time and is logged **(call)**.

### 3.7 Quality

- **XC-21 (P0)** An integration test exists for every booking and money rule.
- **XC-22 (P0)** A test environment receives every release before production, and a release can be rolled back quickly.
- **XC-23 (P2)** A security review happens before the first centre takes real money through the system.
- **XC-25 (P0–P3) Ready for camps without a rewrite (owner).** Camps and kids' clubs are not in version 1, but version 1 is designed so they slot in later without changing existing tables or flows:
  - **People are separate from accounts.** A booking records who booked and paid and, separately, who attends; in version 1 they are the same person. A later camp sign-up adds participants (children) to an account without restructuring.
  - **Orders can be paid in instalments.** An order holds one or more due parts (version 1: one part; camps: a deposit now and the balance by a date), each settled through the ledger.
  - **Cancellation rules are tiers by time before start in any unit.** Courts use hours (BKG-6); camps will use days and fixed amounts such as a non-refundable deposit.
  - **Discount rules sit beside the price grid.** Rules such as sibling or repeat-week discounts, with a no-stacking option, are evaluated by the same pricing engine (PRC-7 snapshot).
  - **Documents carry a sensitivity class.** The document store used for invoices and receipts supports per-document sensitivity, encryption, access logging and retention, ready for health and insurance documents.
  - **Attendance is per person per day.** Check-in (CHK) writes an attendance record that can later hold several participants and several days.
- **XC-26 (P1) Configuration changes never rewrite the past (owner).** Any change an admin makes while customers already hold something under the old settings (customer groups, price lists, booking and cancellation rules, products) applies from an effective date and never retroactively:
  - Bookings keep their price snapshot (PRC-7); passes, memberships and vouchers already sold keep their uses, validity and terms.
  - Renaming changes only a label; references use stable ids.
  - Changing how customers join a group, or its validity, applies to new members by default; applying it to existing members is an explicit choice, shown with its impact first ("affects 612 customers, 41 lose the group earlier").
  - Anything in use (a group, a price list, a product) cannot be deleted, only archived: nothing new is created under it and what exists runs its course.
  - Every change is audited with who, when, and the old and new values (ADM-5).
- **XC-27 (P0 design, P3 tooling) Built for migrating centres in (owner: "extremely important").** Centres arrive with years of data in other systems (CLUBSPIRE and others), and a centre cannot switch without its customers, credit, passes and bookings. The data model is designed for import from the start and the import tooling is ready before the first centre goes live:
  - **Traceable, re-runnable imports.** Every imported record is linked to its source system and external id within an import batch, so an import can be re-run without duplicates (upsert by external id) and every row can be traced back.
  - **History without weakening live rules.** Past bookings, opening credit balances, passes with remaining uses, memberships and group memberships with expiry are importable as they were; imported history is marked as such, so live rules (no overlaps, current prices) are not loosened for new data.
  - **People without passwords.** Passwords cannot be migrated; imported customers are profiles without a login, claimed automatically by signing up with the same verified e-mail; a phone match is only offered and confirmed by reception (AUTH-5). Phones and e-mails are normalised for de-duplication.
  - **Continuity.** Invoice and receipt number series can continue from the old system's last number; imported consents keep their source and date.
  - **Staging, then commit.** Data is loaded into staging, validated, shown as a dry-run report (counts, conflicts, rows that cannot be mapped), and committed per centre; it reuses the single-centre export and restore of XC-6.
  - **One canonical import format plus adapters.** We publish our own import templates (CSV/JSON per entity); each source system gets an adapter to that format, the first built from the first real export a centre provides.
- **XC-24 (P0)** Visual checks of the base design on phone, tablet and desktop, with at least two different centre brandings (§4.1).

## 4. Functional requirements

### 4.1 Centre look (TEN)

- **TEN-1 (P0)** Shared components (calendar, booking steps, account, payment) never hardcode a colour, font or corner radius. They only read named design values, such as surface, text, accent, accent-contrast, radius and heading font.
- **TEN-2 (P0)** A centre's look in version 1 is its **logo, two or three brand colours and a font pair chosen from a curated, self-hosted list**, applied on top of the one base design (ADR-0002).
- **TEN-3 (P0)** Brand colours are checked for readability automatically. Text on a light accent turns dark by itself; a colour that cannot meet WCAG AA contrast is rejected with an explanation.
- **TEN-4 (P0)** The centre's look is in place before the first paint. A page never flashes another centre's or the default design.
- **TEN-5 (P2)** The same values brand e-mails and PDF receipts, generated from one source.
- **TEN-6 (P0)** A centre has public details: name, address, map location, contact phone and e-mail, opening hours, photos, and its terms and operating rules, shown on its public pages.

### 4.2 Accounts and sign-in (AUTH)

- **AUTH-1 (P1)** A customer signs up with e-mail and password, verifies the e-mail, and can reset the password. Their sign-in works at every centre, while each centre holds its own customer profile and data **(call)**.
- **AUTH-2 (P1)** A customer account holds name, e-mail and phone. Date of birth and address are asked only when a feature needs them, such as an invoice or a kids' camp.
- **AUTH-3 (P4, with camps; owner)** A customer can add **family members** (children or a partner) without their own login, and book, pay and check in on their behalf. Not in version 1: for court booking it adds little; it earns its place with camps and kids' clubs. Version 1 is built ready for it (XC-25).
- **AUTH-4 (P0)** Staff accounts are created by the centre admin (or by the platform admin for the first admin) and always use two-factor sign-in.
- **AUTH-5 (P1)** Reception can create a customer profile at the desk with just a name and a phone number, for walk-ins. The customer can later claim it: automatically by signing up with the same verified e-mail; a matching phone number only offers the claim, which reception confirms at the desk, because phone numbers are not verified before SMS (P4) **(call)**.
- **AUTH-6 (P1)** Signing in with Google or Apple is a later option; not required for version 1 **(call)**.

### 4.3 Resources and opening hours (RES)

- **RES-1 (P1)** A centre defines **activities** (squash, padel, badminton, tennis, beach volleyball, bowling, …) and **resources** (court 1, court 2, lane 1, …). A resource can serve several activities, such as a multi-purpose court for tennis, footvolley or football, each with its own prices **(call, from Viktoria)**.
- **RES-8 (P1)** **Court attributes (owner).** A resource carries attributes such as surface (antuka, koberec, beton, …), indoor or outdoor, and floodlights; a price list can differ by attribute. They are shown as small icons next to the court name wherever courts are listed (calendar rows, reception columns, court picker), each with a tooltip on hover or tap. In time slots mode, a surface filter (a dropdown, per BKG-18) appears only when the activity has more than one surface, and the summary names the assigned court with its surface. When courts differ in season, price and rules altogether (indoor hall versus outdoor courts), the centre sets them up as separate activities instead.
- **RES-2 (P1)** Opening hours per weekday, per resource or for the whole centre, with exceptions: public holidays, closed days, changed hours, and temporary closure of one resource (repair, tournament) with a reason.
- **RES-7 (P1)** **Closing a court over existing bookings (call).** The bookings are not cancelled automatically. They are flagged on the reception calendar and the affected customers are e-mailed; reception moves each booking to another court or time, or cancels it with a full refund and no fee.
- **RES-3 (P1)** Seasonal availability: a resource is bookable only within its season, such as outdoor beach courts from 1 May to 30 September.
- **RES-4 (P1)** Booking granularity per activity: slot length (15, 30 or 60 minutes), minimum and maximum booking length (a game can be as short as 30 minutes, owner), the lengths offered to customers (e.g. 30, 60, 90, 120 min), and how far ahead customers may book. Staff are not limited by the booking horizon.
- **RES-5 (P1)** Optional add-ons per activity, such as racket hire, balls or floodlights, with a price, chosen during booking or added at the desk. No stock is kept (the warehouse is P5).
- **RES-6 (P4)** Resources that combine or split, such as one hall that is also two courts, where booking the hall blocks both courts.
- **RES-9 (after P3)** Sport presets. A centre picks a sport from a fixed list, each with its icon and racket mark, or adds its own with a generic icon and a racket switch. The display name stays editable and keeps the sport.
- **RES-10 (after P3)** A court's surface comes from a fixed list with icons; "other" may carry a name, shown beside the court, which pricing and filters treat as "other".

### 4.4 Pricing (PRC)

The model generalises the price lists of real centres. At Centrum Viktoria, price depends on activity, weekday versus weekend, time band (7–15 versus 15–22), customer group (students, a university league), season and surcharges (evening floodlights). Discounts are not flat: on some activities students pay less only on weekday mornings.

- **PRC-1 (P1)** Each activity has one or more **price lists**, each valid for a date range, which handles seasons.
- **PRC-2 (P1)** A price list is a **grid**. Rows are day sets (Mon–Fri, Sat–Sun, public holidays, or any custom set of weekdays) combined with time bands. Columns are **customer groups**. Each cell is a price per hour, or per slot.
- **PRC-3 (P1)** Customer groups are defined by the centre: default (everyone), students, members, a league, seniors, children and so on. A customer belongs to a group **until a date** (for example a student until the ISIC card expires) or permanently. A membership (§4.9) can grant a group.
- **PRC-4 (P1)** When a customer belongs to several groups, they pay the **lowest** applicable price **(call)**.
- **PRC-5 (P1)** A booking that spans two time bands is priced per slot, each slot by its own band.
- **PRC-6 (P1)** Surcharges add to the price under a condition, such as floodlights at 50 CZK per hour after a set time, or only on outdoor resources.
- **PRC-7 (P1)** The price shown before confirming is the price charged. The booking stores a snapshot of the price and how it was made up, so later price changes never touch existing bookings.
- **PRC-8 (P1)** A centre's currency is CZK or EUR. Prices include VAT, and each price list states the VAT rate **(call)**.
- **PRC-10 (P1)** Time bands are any number of ranges per day set, not a fixed morning/evening split. Sprint Brno, for example, prices winter indoor tennis in three bands (7–15, 15–21, 21–22).
- **PRC-11 (P4)** A customer group price can be excluded for some booking types, such as student prices not applying to season-long recurring bookings (as at Sprint Brno).
- **PRC-9 (P1)** A centre admin can preview what a given customer group pays for a given slot, to check a price list before publishing it.

### 4.5 Booking (BKG)

- **BKG-1 (P1)** Public availability view per activity and day: resources against time, free slots highlighted, price per slot for the signed-in customer's groups (or the default price for guests). It works one-handed on a phone.
- **BKG-14 (P1)** **Two ways to pick a slot (owner), switchable by the customer (call):**
  - **Calendar mode:** the grid of resources against time (BKG-1), for customers who want a specific court.
  - **Time slots mode:** a list of available start times and lengths for the chosen day and activity, for customers who just want to play at a time. The system assigns a free resource; the customer can change it before paying. Each start time appears once however many courts are free, as compact chips in a single fixed-position grid with no prices (every time keeps its place on every day, four per row so each row covers the same two hours; taken times stay as faint outlines so the grid never reshuffles; owner); each free chip shows its start and, smaller, when the game ends for the chosen length ("9:30 / do 10:30"), so a half-hour grid is never read as half-hour games (the price is the outcome of the selected slot and appears only in the summary, because price rules can vary in any combination; owner), so a free day stays a calm grid instead of a list per court (owner); a time is offered only if some court is free for the whole chosen length, and past times and bands are not shown.
  - The centre admin sets the default mode per activity and can turn either mode off. The customer switches with one tap, and their choice is remembered on that device and, when signed in, in their account. Staff screens always use the calendar (CAL-1).
- **BKG-17 (P1)** **Calendars show the whole opening day (owner).** Every day view, for customers and staff, covers the full opening hours (typically 6–7:00 to 21–22:00) without becoming a long scroll; being accessible, visible and easy to use is the first priority. The customer view is a horizontal timeline: courts are rows and time runs across, so on desktop the whole day fits without scrolling and on a phone it scrolls sideways, opens at the current time and keeps 44 px tap targets. Time is drawn as runs, not cells: each continuous free stretch is one band with a single outline (individual half-hours reveal themselves only on hover or tap), booked time is one quiet band, past time is hatched, and a line marks now, so the view stays calm whether a day is sold out, half free or almost empty. The reception day view keeps courts as columns for readable names, with compact half-hour rows so the day fits about one screen.
- **BKG-18 (P1)** **Choosing an activity, court or other open-ended list uses a dropdown (call);** chips and segmented controls are only for short, fixed sets such as day/week or afternoon/evening.
- **BKG-15 (P1)** **Sold out is the normal case (owner).** Courts are usually fully booked for the coming days, so the booking pages are designed for scarcity: date chips show how many free times each day has (or "plno"), booked cells stay quiet so the few free ones stand out, and a sold-out day shows the nearest free times on other days and other activities with space that day, instead of an empty grid. Alternatives appear only on a sold-out day: when the chosen day has free times, nothing competes with the main action of picking a time and continuing (owner).
- **BKG-16 (P1)** **Watch for a free slot (call).** On a sold-out day a signed-in customer can watch the day, optionally limited to a part of it (afternoon, evening). When a booking in that window is cancelled or expires, everyone watching gets an e-mail, and the first to book gets it. Watches expire when the day passes. This is lighter than the substitutes and waitlists of P4 (BKG-12), which stay there.
- **BKG-2 (P1)** A customer books one or more consecutive slots on one resource, picks add-ons, sees the final price and pays. **Payment is required by default (owner).**
- **BKG-3 (P1)** **Payment methods at checkout:** card or wallet through the gateway, credit, a pass, a voucher, or benefit cards (§4.12). They can be combined, such as part MultiSport and part credit. The admin chooses which methods each activity offers.
- **BKG-4 (P1)** While the customer pays, the slot is held. A held booking that is not paid within a time limit (default 15 minutes, configurable) expires and the slot is freed (XC-12).
- **BKG-5 (P1)** **Pay later is the centre admin's choice (owner):** it can be allowed per activity, per customer group or per customer (a "trusted" flag). A pay-later booking is unpaid until settled at the desk or online. Benefit-card bookings are pay-later by nature (§4.12).
- **BKG-6 (P1)** A customer cancels their own booking online. **Cancellation fees** are tiers set by the centre: for example 25% under 24 hours, 50% under 12 hours, 75% under 6 hours and 100% for a no-show. A prepaid booking is refunded minus the fee, to credit or to the original payment method, as the centre sets **(call: default to credit)**.
- **BKG-7 (P1)** **Repeat late cancellers and no-shows** are limited. After N late cancellations or no-shows within a period (both set by the centre, for example 2), the customer can only book while holding a deposit (a minimum credit balance) set by the centre, for example 1,000 CZK. Staff can lift the limit.
- **BKG-8 (P1)** Reception books for a customer in a few clicks, including walk-ins with just a name and phone. Reception can **move** a booking to another time or resource; the price is recalculated and any difference is settled.
- **BKG-9 (P1)** Staff mark a booking as a **no-show**, which applies the no-show fee and counts towards BKG-7.
- **BKG-13 (P1)** **Fees nobody prepaid become a debt (call).** A late cancellation or no-show of an unpaid booking (pay later or benefit card) records the fee as an unpaid item on the customer card: a receivable, separate from credit. Credit never goes negative. While a customer owes anything, they cannot book online until they pay it, online or at the desk. The fee is based on the price the customer would have paid at their own group rate, so a benefit-card booking owes a share of the full court price.
- **BKG-10 (P1)** A booking has one status: held, confirmed and unpaid, confirmed and paid, checked in, completed, cancelled, no-show, or expired. Every change is recorded with who and when.
- **BKG-11 (P1)** A customer sees upcoming and past bookings with status, payment and a QR code for check-in, and can add a booking to their calendar (an `.ics` file).
- **BKG-12 (P4)** Recurring bookings for a whole season ("permanent bookings") with their own terms; substitutes and waitlists.

### 4.6 Reception calendar (CAL)

- **CAL-1 (P1)** A day view of all resources against time. Colour and icon show status: unpaid, paid, benefit card, checked in, no-show, blocked by a closure.
- **CAL-7 (P1)** **Colour means "needs attention" (owner).** Booking blocks show only the customer name; time is given by position and details are in the hover card. Paid bookings are neutral; colour and a small mark appear only where reception must act: unpaid (amber, Kč), MultiSport cards to verify (accent outline, MS), no-show (red); a check marks who came. Bookings before now are faded, so attention goes to the hours ahead. This keeps a fully booked day readable.
- **CAL-2 (P1)** **Hovering a booking shows the customer's key details without opening it (owner):** name, phone, groups such as student until a date, what is paid and outstanding, and notes. Clicking opens the booking with all actions.
- **CAL-3 (P1)** Creating a booking from an empty slot, and moving a booking by drag and drop or by dialog.
- **CAL-4 (P1)** Switching days and activities is instant, and the view updates live when online bookings come in **(call)**.
- **CAL-5 (P1)** A week view per resource.
- **CAL-6 (P1)** Works on a reception desktop and on a tablet.

### 4.7 Customer search and customer card (CUS)

- **CUS-1 (P1)** **One search box finds anyone instantly (owner)** by part of a name (ignoring diacritics and case), phone, e-mail, membership number or a scanned QR code. Results appear while typing, within 300 ms at the 95th percentile for a centre with 50,000 customers **(call)**.
- **CUS-6 (P1)** **Many matches stay short (owner).** Every customer search and picker shows at most a handful of ranked results (exact phone or card match first, then customers with a booking today, then recent visitors), the total count with a prompt to refine, a link to the full filtered list, and, in pickers, "Nový zákazník" for someone not yet in the system. Results float over the page as a dropdown and never push content down.
- **CUS-2 (P1)** The **customer card** shows, on one screen: contact details, customer groups with valid-until dates, student status, credit balance, passes with what is left, membership, today's and upcoming bookings, unpaid items, no-show and late-cancellation count, a booking block if any, and staff notes (family members join in P4).
- **CUS-3 (P1)** Every action reception needs starts from the card: book, take payment, top up credit, sell a pass or voucher, mark student status, check in.
- **CUS-4 (P1)** Staff can merge duplicate customer profiles.
- **CUS-7 (P1) Staff can block a customer at their centre (owner).** A blocked customer cannot book or buy online at that centre; reception can still serve them at the desk; credit, passes and history stay. The block carries a reason, shows on the customer card, and block and unblock are audited. It does not affect the person at other centres.
- **CUS-5 (P1)** Opening the card is a logged view of personal data (XC-16).

### 4.8 Check-in (CHK)

- **CHK-0 (P1)** **Check-in is a per-centre setting (owner: confirming every customer is work for nothing).** Default **only when needed**: reception confirms only bookings that need a desk action (unpaid, MultiSport cards to verify, an unverified or expired student claim); every other booking completes by itself when it ends. **Off**: nothing is confirmed and no-shows are marked by hand. **Everyone**: attendance for every booking (centres wanting statistics or preparing for turnstiles, P6). Optional **self check-in**: a tablet at the entrance where customers scan their own booking QR code, with no reception work. A verified student never shows a card again until the status expires (STU-1).
- **CHK-1 (P1)** Each booking has a QR code, shown in the customer's account and in the confirmation e-mail.
- **CHK-2 (P1)** Reception scans the code with the tablet's or phone's camera in the browser. One action checks the customer in and shows whether anything is unpaid or needs verifying, such as a student card or a benefit card.
- **CHK-3 (P1)** Check-in also works from the customer card or the calendar without a code.
- **CHK-4 (P6)** Turnstiles and doors that open on the same code, through the local box.
- **CHK-5 (after P3)** With Rezervace off, a customer shows an entry code; reception's scan takes one entry off a pass, or records a valid membership. Several options: reception picks from a dropdown. A second entry the same day asks first. Reception can undo it the same day. Not available at a self check-in tablet.

### 4.9 Payments (PAY)

- **PAY-1 (P2)** **Online payments through one gateway first**, behind a provider-neutral payment layer so a second gateway can be added. Money goes to the centre's own merchant account, never through the operator. **First gateway: Comgate (call), Stripe with Connect second.** Verified from Comgate's public price list and API documentation, 2026-10-29: Czech centres already use it (Sprint Brno does), so a centre keeps its own contract; the 2026 Start tariff charges nothing for cards, Google Pay and Apple Pay up to 50,000 CZK a month and 1% above that, with prices guaranteed until 31 December 2026; payments, refunds and statements are in its REST API; a `test` flag creates test payments. Recurring payments are enabled per merchant on request, which only affects automatic membership renewal (MEM-2, not in version 1). Development and automated tests run against a mocked Comgate API; live test payments need a Comgate merchant account, the centre's or the operator's. The ADR is software-architect's.
- **PAY-6 (P2)** **Google Pay and Apple Pay are offered at checkout (owner)**, alongside cards and, where the gateway supports them, Czech bank buttons.
- **PAY-2 (P2)** Reception records payments the system cannot take: cash and the bank's standalone card terminal. Each is a ledger entry with the staff member and time.
- **PAY-3 (P2)** Refunds (XC-11): to the original payment method through the gateway, or to credit.
- **PAY-4 (P2)** Every payment produces a **receipt** (PDF and e-mail) with the centre's company details. A customer can request an **invoice** with company name and VAT ID. Numbering runs per centre, in a series set by the centre. Czechia has no EET (since 2023); Slovak eKasa for desk sales is P5.
- **PAY-5 (P2)** A **daily payments summary** per centre lists payments by method and by staff member, so reception can reconcile the cash drawer **(call)**. Full daily closing is P5.

### 4.10 Credit and deposits (CRD)

- **CRD-1 (P2)** **A customer tops up credit online (owner)** through the gateway, and can top up at the desk with cash or terminal. The centre admin sets the preset top-up amounts and whether a custom amount is allowed, with its minimum and maximum; when allowed, the customer (and reception) can enter any amount in that range, otherwise only the presets are offered (owner).
- **CRD-2 (P2)** Credit pays for bookings, add-ons, passes and fees, fully or partly.
- **CRD-3 (P2)** Credit belongs to one centre **(call)**, the centre that received the money.
- **CRD-4 (P8, with loyalty programmes)** A top-up bonus ("top up 2,000, get 2,200") is not in version 1 (owner: free credit is risky unless its customisation is solid). When added, bonus credit is a separate ledger entry with its own rules: not refundable or paid out, its own expiry, whether it is spent before or after paid credit, behaviour on partial refunds, tiers, time-limited promotions and customer groups, and its VAT treatment confirmed by an accountant.
- **CRD-5 (P2)** Unused credit expires by a rule set by the centre, such as one year after the customer's last visit, with an e-mail warning 30 days before **(call)**. Whether unused credit can be paid out is the centre's setting.
- **CRD-6 (P2)** The balance is always the sum of ledger entries (XC-10). The customer sees the entries in their account.

### 4.11 Passes, memberships and vouchers (PAS, MEM, VOU)

- **PAS-1 (P3)** A **pass** is a product a centre defines: one or more services with a number of uses each (such as 5× squash plus 1× sauna plus 2× tennis), optional time-limited validity, and a price.
- **PAS-2 (P3)** Passes are sold online and at the desk, and are used as a payment method when booking. A pass covers whole uses of the matching service; a longer booking draws more uses **(call)**. With Rezervace off, every service of a pass is drawn at the desk.
- **PAS-3 (P3)** The holder can use a pass; family members can use it once they exist (P4) **(call)**. Remaining uses and validity show on the customer card and in the account.
- **MEM-1 (P3)** A **membership** is a period product (monthly or yearly) that grants a customer group, and with it member prices. It can also grant booking further ahead, or a number of free hours per period.
- **MEM-2 (P3)** Membership renewal in version 1 is manual, with an e-mail reminder before expiry. Automatic renewal with a stored card follows later **(call)**.
- **VOU-1 (P3)** **Gift vouchers** with a value are sold online and at the desk, delivered as a printable PDF, and redeemed as payment. A partly used voucher keeps its remaining value **(call)**.
- **VOU-2 (P3)** **Discount codes**: a percentage or an amount off, limited by validity, activity and number of uses.
- **VOU-3 (P3)** Voucher and code strings are long, random and single-use where intended. Guessing is limited: repeated failed attempts from one account or address are blocked for a time.

### 4.12 Benefit cards (BEN) — MultiSport in version 1 (owner)

A benefit card provider pays the centre per visit. The partner contract is between the provider and the centre, not the software, so version 1 needs no agreement with MultiSport.

- **BEN-1 (P1)** A centre enables benefit card providers, MultiSport first, and for each activity sets **how much play one card covers**, for example 30 minutes of squash or 15 minutes of padel. University student vouchers and similar schemes use the same mechanism **(call)**.
- **BEN-2 (P1)** A customer chooses a benefit card as payment when booking online and enters how many cards. The system computes how much the cards cover and what remains to pay. The remainder is paid online, or at the desk if the activity allows pay later.
- **BEN-3 (P1)** At check-in, reception verifies the cards and the holders' ID in the provider's own partner app, then confirms in our system in one click: "N cards used". If fewer cards are presented, the remainder becomes payable.
- **BEN-4 (P1)** A benefit-card booking that is not checked in is a no-show (BKG-9, BKG-7).
- **BEN-5 (P1)** A monthly report of benefit-card visits per provider, for reconciling with the provider's statement.
- **BEN-6 (P9)** Direct integration with the provider's partner API, so a scan in our system also records the visit at the provider. Needs partner API access. [OPEN QUESTION: does MultiSport (Benefit Systems) give software vendors API access, and on what terms? Ask Centrum Viktoria how they record MultiSport visits today.]

### 4.13 Student status (STU) (owner)

- **STU-1 (P1)** Reception verifies a student card, usually ISIC, at the desk and marks the customer as a student until the card's expiry date. Nobody asks again until it expires.
- **STU-2 (P1)** The customer sees their student status and its expiry in their account, and receives an e-mail when it is about to expire.
- **STU-3 (P9, nice-to-have)** Customers verify a valid ISIC card themselves online, through the verification service of GTS Alive, which licenses ISIC in Czechia. [OPEN QUESTION: GTS Alive's Alive Verify API needs a partner agreement; what are the terms for a software vendor?]

### 4.14 Notifications (NOT)

- **NOT-1 (P1)** E-mails, branded per centre (TEN-5 in P2): booking confirmation with QR code and `.ics`, reminder 24 hours before (configurable), cancellation, booking moved, booking expired unpaid, sign-up and password reset.
- **NOT-2 (P2)** Payment receipts, refunds, credit expiry warnings, student status expiry.
- **NOT-3 (P1)** Every e-mail is in the customer's language (§5.3).
- **NOT-4 (P4)** SMS notifications and reminders; newsletters later.

### 4.15 Customer data (GDPR)

- **GDPR-1 (P1)** A customer can download a copy of their data and delete their account. Deletion keeps what the law requires, such as accounting records, and anonymises the rest.
- **GDPR-4 (P1)** **Deletion is per centre (call).** Each centre is the data controller for its own customer profile, so deleting an account or automatic anonymisation applies to that centre's profile. The shared login, which holds only e-mail, password and name, is removed when the customer has no profile left at any centre, or when they choose "delete everywhere" in their account settings.
- **GDPR-2 (P1)** Customers inactive for a period set by the centre (default 3 years) are anonymised automatically **(call)**.
- **GDPR-3 (P1)** Sign-up shows the centre's terms and privacy notice. Marketing consent is separate and optional.

### 4.16 Centre administration (ADM)

- **ADM-1 (P1)** The centre admin manages activities, resources, opening hours and closures, price lists, customer groups, cancellation rules, booking rules, add-ons, payment methods per activity, and benefit card providers.
- **ADM-2 (P1)** Staff accounts with roles and the Refund and Export permissions (§2.2).
- **ADM-3 (P1)** The centre's look (TEN-2, TEN-3) with a live preview, and the centre's public details (TEN-6).
- **ADM-4 (P2)** Company details for receipts and invoices, VAT, invoice number series, and the payment gateway account connection.
- **ADM-5 (P1)** An audit log of staff actions on bookings, money, customers and settings, searchable by the centre admin.

### 4.17 Platform administration (PLT)

- **PLT-1 (P0)** The platform admin creates a centre: name, address, domain, first centre admin, currency, language, timezone. A new centre on the existing base design is ready to configure within about an hour.
- **PLT-2 (P1)** Suspend and reactivate a centre.
- **PLT-3 (P1)** Export and restore a single centre's data (XC-6).
- **PLT-4 (P9)** An onboarding wizard for centres and billing for the service itself. Imports from old systems are no longer here: they are needed before the first centre goes live (XC-27).

### 4.18 Centre modules (MOD)

- **MOD-1 (after P3)** The platform operator sets which modules a centre has: Rezervace, Permanentky a členství, Poukazy a slevové kódy, Kredit, Online platby, Studentský status, Benefitní karty, Check-in. All on by default. Centre admins have no switches and don't see what is off.
- **MOD-2 (after P3)** Rezervace or Permanentky stays on; Benefitní karty need Rezervace and Check-in. Everything else stands alone.
- **MOD-3 (after P3)** A switched-off module disappears from every screen and the api refuses its routes, including public ones.
- **MOD-4 (after P3)** Switching off refuses while something is live, and says what: upcoming and unclosed bookings, unpaid items, unspent passes, valid memberships, voucher and credit balances, payments and refunds in progress, unconfirmed benefit cards. Switching on restores everything.
- **MOD-5 (after P3)** Money, retention and erasure run whatever is off; a customer's data copy keeps old data.

## 5. Non-functional requirements

### 5.1 Performance

- **NFR-1** Customer search: under 300 ms at the 95th percentile (CUS-1).
- **NFR-2** Reception calendar for one day: under 1 second to load, and updates from other users within 5 seconds **(call)**.
- **NFR-3** Public availability view: under 2 seconds on a mid-range phone over 4G **(call)**.

### 5.2 Devices and accessibility

- **NFR-4** No device is assumed to be the customers' main one: every customer screen is designed for both phone and desktop, and works from 360 px wide up. Reception uses a desktop, plus a tablet or phone for QR check-in (CHK-2); admins use a desktop.
- **NFR-5** WCAG 2.1 AA, touch targets at least 44 px, full keyboard use for staff screens.
- **NFR-6** Current versions of Chrome, Safari, Firefox and Edge, including iOS Safari.

### 5.3 Language, currency, time

- **NFR-7** Interface and e-mails in Czech and English in version 1; Slovak in P5, with eKasa **(call)**. A centre sets its default language; a customer can switch.
- **NFR-8** Each centre has a timezone (Europe/Prague by default). Bookings are stored as absolute times and shown in the centre's time, correct across daylight saving changes.
- **NFR-9** Money is stored in minor units with its currency; no floating-point amounts.

### 5.4 Reliability and operations

- **NFR-10** Backups daily, restore tested; a single centre restorable on its own (XC-6).
- **NFR-11** Monitoring and logs per centre; no personal data or secrets in logs.
- **NFR-12** Local development with one command: Docker Compose with PostgreSQL and Keycloak.

## 6. Technology and architecture

The stack is locked by **ADR-0001** in `.wiki/decisions.md`: api in NestJS 11 with Prisma and PostgreSQL, Keycloak for sign-in, web in React 19 with Vite and MUI, mobile (from P7) in Expo. This supersedes the handoff's Spring Boot and Next.js.

Binding architectural rules from the handoff:

- **ARC-1** **Business rules live only in the api:** prices, availability, payments and who may do what. The web and mobile apps show data and pass requests on; they never decide a price or whether a slot is free.
- **ARC-2** The api contract is OpenAPI; the web and mobile clients are generated from it.
- **ARC-3** One web app with three areas: the centre's public booking pages, the customer's account, and reception and admin.
- **ARC-4** The centre's look is applied before the first paint (TEN-4). With a single-page web app this means the centre's design values are delivered with the initial HTML for the requested address. The mechanism is software-architect's decision.
- **ARC-5** Tenancy enforcement with row-level security (XC-2) and the no-overlap exclusion constraint (XC-7) are part of the first migrations.

- **ARC-6** Dropdowns and date pickers have designed open states (mockups: screen-component-dropdown, screen-component-date-picker): popovers on desktop, bottom sheets on phones, full keyboard support. Dates use MUI's free DateCalendar; the admin date range is built on it, because MUI's DateRangePicker is a paid Pro component (MUI X Pro licence) and must not be adopted without an ADR. The customer date picker shows per-day availability (free / sold out).

Open architecture decisions, for software-architect's stack-lock follow-ups:

- [OPEN QUESTION: Keycloak tenant model. Recommendation (call): one realm for all centres; staff carry their centre memberships and roles as token claims; customers are one identity across centres with a profile per centre.]
- [OPEN QUESTION: how centre custom domains get TLS certificates and how the address is mapped to a centre.]
- [OPEN QUESTION: hosting and the secret store per environment.]

## 7. Phases and roadmap

Every phase ends usable, tested, and security-reviewed where money or personal data are involved.

| Phase | What | In version 1 |
|---|---|---|
| P0 | Repos, CI, local stack, api and web skeletons, centres (tenants) with row-level security, sign-in and roles, the base design with centre branding | Yes |
| P1 | Core booking: activities, resources, opening hours, price lists, availability, booking and cancelling, pay-later rules, customer accounts, the reception calendar, customer search and card, QR check-in, MultiSport and student status, e-mails | Yes |
| P2 | Money: online payments (one gateway first), desk payments, refunds, credit and deposits (ledger), cancellation fees charged, receipts and invoices, daily payments summary | Yes |
| P3 | Passes (multi-service, time-limited), memberships, vouchers and discount codes; data import tooling with the canonical import format and a dry-run report (XC-27) | Yes |
| P4 | Camps first (owner: the strongest edge after version 1 — centres run them on e-mailed Word forms today), with family members; then lessons, courses and coaches, capacities, substitutes and waitlists, recurring bookings, kids' clubs and camps, combined resources, SMS | — |
| P5 | Reception: the till, the warehouse, daily closing, accounting exports (Pohoda, Money S3), eKasa (Slovakia), Slovak language | — |
| P6 | Access with hardware: turnstiles, card readers and controllers through the local box; court lighting | — |
| P7 | The mobile app (Expo) and the installable web app, in the centre's look | — |
| P8 | Reports for owners (occupancy, revenue, passes sold), chains of centres, company accounts and benefit cards for companies, leagues and tournaments, loyalty | — |
| P9 | Onboarding wizard, billing for the service; more import adapters; direct MultiSport and ISIC integrations | — |

Alongside P1, the owner talks to about ten centre managers about what they use, what they pay, what annoys them and what would make them switch. Their answers can reorder P4–P9.

The domain model (centres, activities, resources, price lists, bookings, customers, ledger) is designed first for version 1, with room for the later phases, and approved once before P1 (`/generate-erd`).

## 8. Feature catalogue

The CLUBSPIRE comparison from the handoff, from public sources collected 2026-10-29. "Confirmed" means the vendor's own public pages state it; "to verify" means usual in the category but not confirmed for CLUBSPIRE. Owner decision: build everything we can for version 1.

| Feature | What it does | Who uses it | CLUBSPIRE | Phase | Version 1 |
|---|---|---|---|---|---|
| Online booking | Customers book and pay courts online | Customer | Confirmed | P1 | Yes |
| Automated payments | Online payment at booking | Customer | Confirmed | P2 | Yes |
| Price lists by time, day, season, group | Price grids (§4.4) | Owner | To verify | P1 | Yes |
| Opening hours and exceptions | Hours, holidays, closures | Owner | To verify | P1 | Yes |
| Cancellation fees | Fee tiers by notice | Customer, reception | Confirmed | P1–P2 | Yes |
| Deposits | Credit ledger, deposits for limited customers | Customer, reception | Confirmed | P2 | Yes |
| Passes | Multi-service, time-limited | Customer, reception | Confirmed | P3 | Yes |
| Memberships | Period products granting member prices | Customer, owner | Confirmed | P3 | Yes |
| Vouchers | Gift vouchers and discount codes | Customer, reception | Confirmed | P3 | Yes |
| Benefit cards (MultiSport) | Cards as payment, recorded at check-in | Customer, reception | To verify | P1 | Yes |
| Family accounts | Book and pay for family members | Customer | To verify | P4 | — |
| Customer app in the centre's look | Per-centre branding | Customer | Confirmed | P0 web / P7 app | Web yes, app no |
| E-mail notifications | Confirmations and reminders | Customer | To verify | P1 | Yes |
| Invoices and receipts | Per payment, per centre series | Customer, owner | To verify | P2 | Yes |
| QR check-in | Code scanned at reception | Reception | Express check-in confirmed | P1 | Yes |
| Recurring bookings | Season-long bookings | Customer, reception | To verify | P4 | — |
| Combined resources | One hall as two courts | Owner | To verify | P4 | — |
| Substitutes and waitlists | Fill freed slots | Customer | Confirmed | P4 | — |
| Group lessons and courses | Coaches and capacities, booked from a phone | Customer, coach | Confirmed (via an app built on it) | P4 | — |
| Kids' clubs and camps | Sign-up forms and attendance | Customer, coach | To verify | P4 | — |
| SMS, newsletters | Reminders and marketing | Customer, owner | To verify | P4 | — |
| Point of sale and warehouse | Till and stock | Reception | Confirmed | P5 | — |
| Accounting exports | Pohoda, Money S3 | Owner | To verify | P5 | — |
| eKasa | Slovak desk sales | Reception | To verify | P5 | — |
| Access control | Turnstiles, readers | Reception | Confirmed | P6 | — |
| Court lighting control | Lights follow bookings | Owner | To verify | P6 | — |
| Mobile app | Native app in the centre's look | Customer | Confirmed | P7 | — |
| Owner reports | Occupancy, revenue, passes sold | Owner | To verify | P8 | — |
| Chains of centres | Several centres, shared customers | Owner | To verify | P8 | — |
| Company accounts | Employers paying for employees | Owner | To verify | P8 | — |
| Leagues and tournaments | Squash, padel competitions | Customer, owner | To verify | P8 | — |
| Loyalty programmes | Rewards for regulars, top-up bonuses (CRD-4) | Customer | To verify | P8 | — |
| Staff shifts | Roles and shift planning | Owner | To verify | P8 | — |

## 9. Version 1 definition

Version 1 is phases P0 to P3 complete, which includes MultiSport (BEN-1 to BEN-5) and student status (STU-1, STU-2). It is sold first to centres without turnstiles or a till.

**Pilot (owner).** The first centre is most likely Centrum Viktoria or Sprint Brno; neither is decided, so neither drives scope. Both centres' price lists must be expressible in version 1 without special cases.

**Release model (call).** Phases P0 to P3 are internal build increments on the test environment. The first live centre starts on the complete version 1, so P1 is built money-aware from the start: holds, refunds, fees and the deposit rule are designed together with the P2 ledger rather than built twice. The security review (XC-23) happens before that first launch.

## 10. Glossary

| Term | Meaning |
|---|---|
| Centre | A sports or leisure centre; one tenant of the system |
| Activity | A bookable sport or service, such as squash |
| Resource | A bookable physical thing, such as court 3 or bowling lane 1 |
| Slot | The smallest bookable unit of time on a resource |
| Price list | A price grid for one activity, valid for a date range |
| Customer group | A set of customers with their own prices, such as students |
| Credit | A customer's prepaid balance at one centre, kept as a ledger |
| Pass (permanentka) | Prepaid uses of one or more services |
| Membership | A period product granting member prices and benefits |
| Benefit card | A card from a provider such as MultiSport that pays the centre per visit |
| Held booking | A booking waiting for payment, which expires if unpaid |
| No-show | A confirmed booking the customer did not turn up for |
| Base design | The one shared design every centre's look is built on (ADR-0002) |

## 11. Open questions

Collected from the tags above and the session; mirrored in `.wiki/open-questions.md`.

1. Resolved: Comgate first, Stripe second (PAY-1).
2. [OPEN QUESTION: Keycloak tenant model; recommendation one realm.]
3. [OPEN QUESTION: Custom-domain TLS and address-to-centre mapping.]
4. [OPEN QUESTION: Hosting and secret store per environment.]
5. [OPEN QUESTION: MultiSport partner API access for software vendors, and how Centrum Viktoria records MultiSport visits today.]
6. [OPEN QUESTION: GTS Alive (ISIC) verification API terms for a software vendor.]
7. [OPEN QUESTION: Centrum Viktoria's padel page shows two price tables; are they summer and winter seasons?]
8. [OPEN QUESTION: Centrum Viktoria accepts "student confirmations" as payment units (two per hour on some sports). What are they, and do other centres use similar schemes? Modelled as a benefit card provider until known (BEN-1).]
9. [OPEN QUESTION: VAT: are typical centres VAT payers, and which rates apply to court hire versus passes and vouchers? Needs an accountant's answer before P2.]
11. [OPEN QUESTION: What can centres export from their current systems (CLUBSPIRE and others), and in which formats? The first adapter is built from the first real export a centre provides (XC-27).]
10. [OPEN QUESTION: The GDPR processing contract template between the operator and each centre; needs legal input before the first paying centre.]
