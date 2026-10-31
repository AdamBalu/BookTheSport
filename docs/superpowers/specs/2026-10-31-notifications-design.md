# Notifications — design (2026-10-31)

Card: `.wiki/features/notifications.md`. Effective fidelity: **strict** (card `inherit`, CLAUDE.md `VISUAL_FIDELITY: strict`). ERD: `docs/erd.md` (Approved 2026-10-29), diagrams 1 and 3. Earlier designs this one builds on and never redesigns: `docs/superpowers/specs/2026-10-30-customer-booking-design.md` (the outbox table, `outboxRow`, BKG-16 watches, §18 multi-court orders; cited as "booking §n"), `2026-10-30-reception-calendar-design.md` (`booking_moved`, staff cancel; "calendar §n"), `2026-10-30-customers-design.md` (merge steps; "customers §n"), `2026-10-29-centre-look-design.md` (palette, logo), `2026-10-30-resources-opening-hours-design.md` §6 (the closure e-mail contract).

**Dependency.** Everything this card reads and writes is on `main`: the outbox rows, `src/booking/me/ics.ts`, `src/site/look/palette.ts`, the merge step, the rules and profile routes. It needs nothing unfinished from check-in (it writes no outbox row; check-in design §1).

**Stack.** ADR-0001 names no mail provider, so this card uses plain SMTP behind a port. Mailpit is already in `docker-compose.yml` (1025 / 8025). No vendor contract is assumed and nobody is contacted.

## 1. Intent, goals, non-goals

**Intent.** The rows the booking cards have been writing since customer-booking start reaching people: within about a minute, once per event, in the customer's language, looking like their centre, and never saying something that is no longer true. A failure of the mail server loses nothing and blocks no booking.

**In scope**
- **NOT-1** booking confirmation with QR codes and `.ics`, reminder (24 h by default, configurable per centre), cancellation, booking moved, booking expired unpaid.
- **NOT-1 sign-up and password reset:** Keycloak already sends both through its own SMTP (ADR-0019; the ERD's entity row says so). This card adds only a small Keycloak e-mail theme with our copy in cs and en, and proves the language (§2.7).
- **NOT-3 / NFR-7** every e-mail in the customer's language (cs, en).
- **RES-7** the closure e-mail. **BKG-16** the watch e-mail. Both rows exist today.
- **CHK-1** the QR in the confirmation e-mail (booking §18.6, one per court).
- **TEN-5 for our own e-mails.** TEN-5 is P2, but the card's seed asks for branded confirmations and the values already exist, so the layout takes the logo, the accent and the centre's name from day one. It costs one function (architect's call 2).
- The reminder lead on `screen-admin-booking-rules` (gap drawing) and the customer's reminder toggle, already drawn on `screen-account-profile`.

**Out of scope (owner card)**
- **NOT-2** `payment_receipt`, `refund_issued`, `credit_expiry_warning`, `student_status_expiry`, `membership_expiry` [payments, credit, student-status, passes-memberships-vouchers]. Their enum values exist; each card writes its rows and registers a `NotificationSource` (§7.1). A row of a kind with no source fails visibly (§5.4).
- **NOT-4** SMS and newsletters. Bounce processing and delivery webhooks, which need a provider contract.
- Per-centre SMTP servers or sending domains (no DKIM set-up per centre in v1; §2.5).
- Keycloak e-mails in the centre's look (shared realm, no centre context in the e-mail; TEN-5, P2).
- Staff notifications: the "support requests notify nobody" open question. The outbox recipient is a `CustomerProfile` and NOT-1 lists no staff e-mail, so it stays open (§16).
- An admin screen of sent e-mails, editable templates, resending. None is required by the spec.
- The card's indicative `PUT /admin/settings/notifications` and `GET /dev/mail`: the lead rides on `/booking/rules` as check-in's settings do (check-in call 13), and Mailpit's own API serves verification.

## 2. Domain model

### 2.1 A row's life
```
pending ──claimed──▶ sending ──SMTP accepted──▶ sent
   ▲                    │ ├─temporary failure, tries left──▶ pending (later sendAfter)
   │                    │ ├─mail server unavailable────────▶ pending (attempt not counted)
   └─lease lapsed───────┘ ├─rejected / tries used up───────▶ failed  (outcome)
                          └─no address / no longer true / too late ──▶ skipped (outcome)
```
- `sent`, `failed` and `skipped` are final. Nothing re-sends them; there is no resend in v1.
- The row holds **ids, instants and amounts only** (booking §6). Address, name and centre look are read at send time, so a corrected e-mail or a merge applies without touching the row, and nothing personal sits in the outbox.
- **One row per event, at-least-once sending.** The `(centre_id, dedupe_key)` unique gives one row per event. A crash between the mail server's accept and the `sent` write can repeat one e-mail; the alternative, at-most-once, can lose a confirmation and is worse (§5.3, ADR draft A). The ERD's "exactly-once" wording is corrected (§3.3).

### 2.2 Which events send what

| Kind | Written by (exists unless marked) | Dedupe key | Payload | Goes to | Attachments |
|---|---|---|---|---|---|
| `booking_confirmed` | online confirm, desk create | `…:<orderId>` | `{ orderId }` | booker | one QR PNG per court (inline), `.ics` with every court |
| `booking_reminder` | **new**, §2.6 | `…:<orderId>:<startEpochSeconds>` | `{ orderId, startsAt }` | booker | one QR per court starting then |
| `booking_cancelled` | customer and staff cancel (`cancelCore`) | `…:<bookingId>` | `{ bookingId, feeMinor }` | booker | none |
| `booking_moved` | desk move | `…:<bookingId>:<revision>` | `{ bookingId, revision }` | booker | its QR (unchanged), `.ics` (same `UID`, so a calendar updates the event) |
| `booking_expired` | hold sweep, insert paths | `…:<orderId>` | `{ orderId }` | booker | none |
| `resource_closure` | `BookingClosureImpact` | `…:<closureId>:<bookingId>` | `{ closureId, bookingId }` | booker | none |
| `watch_slot_free` | `notifyWatchers` | **changed, §7.3** | **+ freed window, §7.3** | watcher | none |

A no-show, a check-in, a released hold and a booking outside shortened hours send nothing: NOT-1 lists none, and the calendar and booking designs say the same.

### 2.3 Is it still true? (checked at send time, in the tenant transaction)

Every rule that says "no longer true" ends the row as `skipped` with outcome `stale`. The pure rules live in `src/booking/notifications/booking-mail-rules.ts`. "Live" = `confirmed_unpaid`, `confirmed_paid` or `checked_in`.

| Kind | Sent only when |
|---|---|
| `booking_confirmed` | at least one booking of the order is live and has not ended. The e-mail lists those only, as they are now. |
| `booking_reminder` | at least one booking of the order is `confirmed_*`, starts at the payload's `startsAt`, and that is still in the future. |
| `booking_cancelled` | the booking is `cancelled`. Always true once written. |
| `booking_moved` | the booking is `confirmed_*`, has not ended, and `revision` is its latest `moved` event's. An earlier revision is skipped: the later row carries the current time. |
| `booking_expired` | the bookings are `expired`, the earliest has not started, and the booker has no live or held booking overlapping them on the same resource (rebooked it meanwhile). |
| `resource_closure` | the closure is not soft-deleted, the booking is `confirmed_*`, has not ended, and still overlaps the closure on its resource. |
| `watch_slot_free` | the watch is live, its date is today or later (centre time), the watcher is not blocked online (ADR-0064), at least one freed window has not ended and is not overlapped by another active booking on its resource (the same active predicate as `booking_no_overlap`), and the same watch got no `sent` e-mail in the last 15 minutes (architect's call 5). |

Before those rules, for every kind:
- **Too late:** `now − createdAt > 48 h` → `skipped`, outcome `too_late`. Measured from `createdAt`, because retries push `sendAfter` forward and an outage would otherwise never age out. This covers a long mail or worker outage, a reactivated centre (§12) and the rows already queued on dev and on the live copy when this card lands.
- **No address:** §2.4 → `skipped`, outcome `no_address`.

### 2.4 Recipient and language
- **Address:** the recipient's `CustomerProfile.emailNormalized`, read at send time. The centre's profile is the data controller's record (GDPR-4); the account mirror is never read. A signed-in customer's profile follows the verified token e-mail (`me.service.ts`).
- **A merged recipient:** follow `mergedIntoId` once (chains are flattened, ADR-0060). The merge step already moves pending rows; this covers a row that was `sending` at the merge and returned by lease.
- **No address** (desk or walk-in without e-mail, later an anonymised profile whose e-mail GDPR nulls) → `skipped` / `no_address`, nothing logged beyond the count. The row is still written by every cause; `emailQueued` stays "the row exists" and the web also needs the profile's e-mail before it says anything (§10).
- **Language:** the row's `language`, the profile's at the cause (`OutboxRowInput`). The merge step also rewrites it to the survivor's (§7.4). Copy is `Record<Language, …>`, so adding Slovak in P5 fails the compile until every string exists.
- **No names in e-mails.** "Dobrý den," with no name: Czech vocatives cannot be derived (check-in §10), it keeps copy gender-neutral, and an e-mail typed wrongly at the desk exposes less.

### 2.5 Sender and look
- **From:** `"<Centre name>" <MAIL_FROM_ADDRESS>`. One platform sending address (`no-reply@…`, env), the centre's name as the display name, passed as nodemailer's address object with CR and LF stripped, so `skript` cannot inject a header.
- **Reply-To:** the centre's `CentreSite.contactEmail` when set, otherwise none. A customer's reply reaches the centre, and no centre needs DNS records for its own domain in v1.
- **Headers:** `Message-ID: <outboxId@<from domain>>`, stable across retries (§5.3); `Auto-Submitted: auto-generated`. No `List-Unsubscribe`: these are transactional.
- **Look (TEN-5):** one layout, `src/notifications/mail/mail-layout.ts`, pure. Values come from one source: `derivePalette(accent, secondary).light` (`src/site/look/palette.ts`) and the base tokens of `docs/design-language.md` §7 for everything else (canvas, surface, text, muted, border, radius 16, button 52 px high, body 16/1.5, page title 22/700, caption 13). Light scheme only, `color-scheme: light`. Table layout with inline styles.
- **Logo:** an absolute URL to the public file route (`browserFileUrl`, a PNG by the image pipeline, served while suspended too). Alt text is the centre's name; with no logo the name is set as text. The font is the centre's pair's first family plus `system-ui, sans-serif`, without loading a web font.
- **QR:** a PNG from `qrcode` (`errorCorrectionLevel: 'M'`, as `web/src/components/QrCode.tsx`, encoding the raw `qrToken`), attached inline by `cid`. Never a data URI (Gmail drops them), never a hosted URL (no QR token in a URL, check-in's binding invariant). The text part omits it and points to "Moje rezervace".
- **Links:** `webOriginOf(publicWeb, host) + path`. Host: in stage and production the custom domain when set, else `<slug>.<first base domain>`; elsewhere always `<slug>.<first base domain>`, because jih's `sportcentrum-jih.test` opens nowhere in dev or on the live copy. Paths carry ids and dates only: `/bookings/<id>` (one court), `/bookings` (several), `/book/<activityId>` with the booking picker's date parameter (`booking.params.ts`).
- **Centre-written text** (XC-19): `html` tagged template in `mail-html.ts` escapes every interpolation, with `raw()` only for its own nested output. Subject and `.ics` take plain text (`.ics` has its own escaping). Dates come from `localPartsOf` (ADR-0037), 1440 renders as 24:00, money from `Intl.NumberFormat(language, { currency })` (NFR-9).

### 2.6 Reminders
- **Setting:** `CentreSettings.reminderLeadHours`, 0–168, default 24, **0 = off** (as `lateCancelLimitCount`). `CustomerProfile.reminderEmails`, default true, is the customer's toggle (drawn on `screen-account-profile`).
- **`BookingRemindersTask`** (every 5 minutes, ADR-0057): per active centre with a lead above 0, reads bookings with status `confirmed_*`, `origin ≠ imported_history`, `now < startsAt ≤ now + lead`, whose booker has `reminderEmails = true`, with their `moved` events. Then **skips** a booking created after `startsAt − lead` (just booked: the confirmation has it) and one moved after `startsAt − lead` (the moved e-mail has it). Groups the rest by `(orderId, startsAt)` and writes one row per group with `skipDuplicates`.
- **Why written late, not at confirmation:** a lead change, a move and a cancel then need no row maintenance. The key carries the start, so a booking moved earlier than its window gets its one reminder for the new time, and a repeated sweep writes nothing.
- A reminder is never sent after the start (§2.3). During a sweep outage it comes late but before the start.

### 2.7 Copy (binding; `booking-mail.copy.ts`; `{…}` are values)

Greeting "Dobrý den," / "Hello,". Footer on all: centre name, address, phone, e-mail as plain text. Every court is shown as "Squash · Kurt 2" over "čt 12. 11. 2026, 18:00–19:00" / "Thu 12 Nov 2026, 18:00–19:00". With several courts, one subject without the activity.

| Kind | Subject cs / en | Heading cs / en | Body cs / en |
|---|---|---|---|
| confirmed | Rezervace potvrzena: {activity}, {when} / Booking confirmed: {activity}, {when} | Rezervace je potvrzená / Your booking is confirmed | Courts, then "Cena {total} · zaplatíte na recepci" / "Price {total} · pay at reception", or "Zaplaceno" / "Paid" when every court is `confirmed_paid`. No price line when a court of the order is no longer live (the order's total would be wrong). QR with "Kód rezervace" / "Booking code" per court. Button "Moje rezervace" / "My bookings". |
| reminder | Připomínka: {activity}, {when} / Reminder: {activity}, {when} | Připomínáme vaši rezervaci / A reminder of your booking | Courts, QR. Button "Moje rezervace" / "My bookings". Caption "Připomínky můžete vypnout v profilu." / "You can turn reminders off in your profile." |
| cancelled | Rezervace zrušena: {activity}, {when} / Booking cancelled: {activity}, {when} | Rezervace je zrušená / Your booking is cancelled | The court. With a fee: "Storno poplatek: {fee}" / "Cancellation fee: {fee}". Button "Rezervovat znovu" / "Book again". Nothing about refunds (P2). |
| moved | Rezervace přesunuta: {activity}, {when} / Booking moved: {activity}, {when} | Rezervace je přesunutá / Your booking has moved | "Nově" / "Now" with the court, "Původně" / "Was" with the old court and time (from the `moved` event). With a price change: "Nová cena: {total}" / "New price: {total}". QR with "Kód zůstává stejný." / "The code stays the same." Button "Moje rezervace" / "My bookings". |
| expired | Rezervace vypršela: {activity}, {when} / Booking expired: {activity}, {when} | Rezervace vypršela / Your booking expired | "Rezervaci se nepodařilo včas dokončit, proto jsme čas uvolnili. Pokud je stále volný, můžete ho rezervovat znovu." / "The booking wasn't completed in time, so the time was released. If it's still free, you can book it again." Button "Rezervovat" / "Book". |
| closure | Kurt bude zavřený: {activity}, {when} / Court closed: {activity}, {when} | Kurt bude v čase vaší rezervace zavřený / The court will be closed during your booking | The court. "Rezervace zůstává platná. Recepce ji přesune, nebo zruší bez poplatku." / "Your booking stays valid. Reception will move it, or cancel it free of charge." Then "Recepce: {phone}, {e-mail}" / "Reception: {phone}, {e-mail}" when set. The closure's `reason` is not shown (staff wrote it for the calendar). |
| watch | Uvolnil se čas: {activity}, {day} / A time opened up: {activity}, {day} | V hlídaném čase se něco uvolnilo / A time opened up while you were watching | "{activity}, {day} {part}." "Termín tím nedržíme: kdo dřív rezervuje, ten hraje." / "Watching does not hold a time: whoever books first plays." Button "Rezervovat" / "Book". |

**Keycloak theme** (`keycloak/themes/bookthesport/email/`): `theme.properties` (`parent=base`), `messages/messages_{cs,en}.properties` overriding only `emailVerificationSubject/Body/BodyHtml` and `passwordResetSubject/Body/BodyHtml`, with the argument positions of Keycloak's bundled file. cs: "Ověřte svůj e-mail" with "Potvrďte prosím svou adresu odkazem. Odkaz platí {expiry}." and "Nastavení nového hesla" with "Nové heslo si nastavíte odkazem. Odkaz platí {expiry}. Pokud jste o to nežádali, e-mail ignorujte." en likewise. Sender stays "BookTheSport". Realm: `"emailTheme": "bookthesport"`.

## 3. Schema delta and ERD delta

### 3.1 Prisma
```prisma
enum OutboxStatus { pending  sending  sent  skipped  failed  @@map("outbox_status") }

/// Why a row ended as `skipped` or `failed`. Never a message from the mail server.
enum NotificationOutcome {
  no_address
  stale
  too_late
  rejected
  retries_exhausted
  no_source
  @@map("notification_outcome")
}

model NotificationOutbox {
  // existing columns unchanged, plus:
  attempts  Int                  @default(0)
  claimedAt DateTime?            @map("claimed_at") @db.Timestamptz(3)
  sentAt    DateTime?            @map("sent_at") @db.Timestamptz(3)
  outcome   NotificationOutcome?
  // replaces @@index([status, sendAfter]): the worker always reads one centre under RLS
  @@index([centreId, status, sendAfter])
}

model CentreSettings {
  /// NOT-1: hours before the start; 0 = no reminders. Hand-SQL CHECK centre_settings_reminder_lead.
  reminderLeadHours Int @default(24) @map("reminder_lead_hours")
}

model CustomerProfile {
  /// NOT-1, screen-account-profile: the customer's reminder toggle.
  reminderEmails Boolean @default(true) @map("reminder_emails")
}
```

### 3.2 Migrations (generated; hand-SQL block per ADR-0010)
```sql
ALTER TABLE centre_settings ADD CONSTRAINT centre_settings_reminder_lead CHECK (reminder_lead_hours BETWEEN 0 AND 168);
ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_outcome CHECK (
  CASE status
    WHEN 'sent' THEN sent_at IS NOT NULL AND outcome IS NULL
    WHEN 'skipped' THEN outcome IS NOT NULL AND sent_at IS NULL
    WHEN 'failed' THEN outcome IS NOT NULL AND sent_at IS NULL
    WHEN 'sending' THEN claimed_at IS NOT NULL
    ELSE outcome IS NULL
  END AND attempts >= 0);
```
No new table, so RLS is unchanged: `notification_outbox` is forced-RLS since customer-booking and `tenancy-invariants` stays green. PostgreSQL refuses a new enum value in the transaction that adds it, so this is **two migrations**: `*_notifications` (generated: enums, columns, index) and `*_notifications_checks` (`--create-only`, the block above). Existing rows stay `pending` and age out by §2.3. Snapshots are catalog-driven, so the new columns need no code; old archives fail the fingerprint as after any migration (ADR-0034).

### 3.3 ERD fragments (`api-dev` lands them with the schema, T1)
Diagram 1:
```
CentreSettings:     int reminderLeadHours "0 = off, default 24"           (drop "pending: notifications")
CustomerProfile:    boolean reminderEmails "default true"
NotificationOutbox: OutboxStatus status
                    int attempts
                    timestamptz claimedAt
                    timestamptz sentAt
                    NotificationOutcome outcome
                    jsonb payload "ids, instants and amounts, no PII"
```
`Entities`: the `NotificationOutbox` row becomes "E-mails written in the same transaction as their cause and sent by a worker. The dedupe key allows one row per event (for example one closure e-mail per booking); a crash can repeat a send, with the same `Message-ID`. The payload holds ids, instants and amounts only; the address and look are read at send time. Sign-up and reset e-mails are Keycloak's."

`Enums`: `OutboxStatus`: `pending`, `sending`, `sent`, `skipped`, `failed`. New `NotificationOutcome`: `no_address`, `stale`, `too_late`, `rejected`, `retries_exhausted`, `no_source`.

`## Design choices` (next free numbers):
- **Sending is at-least-once with a stable `Message-ID`.** Alternative: at-most-once (mark before sending). Why: a lost confirmation hurts more than a rare duplicate.
- **Whether an e-mail is still true is decided at send time.** Alternative: cancel rows from every later cause. Why: no cause has to know about earlier rows, and retries cannot reorder facts.
- **Reminders are written by a sweep inside the lead window.** Alternative: a row at confirmation with a future `sendAfter`. Why: lead changes and moves need no maintenance.
- **The customer's reminder toggle is a profile column, not a `ConsentRecord`.** Why: a reminder is a service message; consent records are for what needs proof (GDPR-3).

## 4. API contract

**No new route.** The worker has no HTTP surface. `npm run openapi:dump`, then `generate-api` on web and mobile (additive).

| Route (existing) | Change | Access |
|---|---|---|
| `GET /booking/rules` | `BookingRulesDto.reminderLeadHours: number` | staff reception (unchanged) |
| `PUT /booking/rules` | `SaveBookingRulesDto.reminderLeadHours?: number` (`@IsInt`, 0–168; absent = unchanged, as `checkIn`); audited as `CentreSettings` changed fields; a value outside the range → 400 by validation | staff centre admin (unchanged) |
| `GET /me` (`MeDto`'s profile), `PATCH /me/profile` answer | `MyProfileDto.reminderEmails: boolean`, `reminderLeadHours: number` (the centre's; the toggle's label and its visibility) | signedIn (unchanged) |
| `PATCH /me/profile` | `UpdateMyProfileDto.reminderEmails?: boolean`; the answer as today; a staff card route never writes it | signedIn (unchanged) |

No new `ErrorCode`.

**Env (Joi `ConfigSchema` + `AppConfigService.mail` + `.example.env` + `test/config/.env.test`).** `SMTP_HOST` and `SMTP_PORT` (defaults `localhost`, 1025; required in stage and production), `SMTP_SECURE` (default false), `SMTP_USER`, `SMTP_PASSWORD` (optional; from the secret store, XC-18), `MAIL_FROM_ADDRESS` (default `no-reply@bookthesport.test`; required in stage and production). The defaults keep an existing dev `api/.env` booting (`.wiki/dev-environment.md`). In stage and production `requireTLS` is on unless `SMTP_SECURE`.

## 5. The delivery worker

`src/notifications/cron/notifications-send.task.ts` (`NotificationsSendTask`), run every minute by `src/cron/notifications-send.ts` through `runTask(NotificationsCronModule, NotificationsSendTask)` (ADR-0057). Own root module, never `AppModule`.

### 5.1 One run
1. List active, non-deleted centres (`centre` is readable by `bts_app`, as the hold sweep). A suspended centre is skipped entirely (ADR-0033).
2. Round-robin over the centres, each turn one batch of 20, until no centre has work or the run's 50 s budget ends. One busy centre cannot starve the others.
3. Each turn, in order:
   - **Lease:** in `TenantDb.run`, `status = sending AND claimed_at < now − 15 min` → `pending`; if its `attempts ≥ 5`, → `failed` / `retries_exhausted`.
   - **Claim:** in `TenantDb.run`:
     ```sql
     UPDATE notification_outbox SET status = 'sending', claimed_at = $now, attempts = attempts + 1, updated_at = $now
     WHERE id IN (SELECT id FROM notification_outbox
                  WHERE status = 'pending' AND send_after <= $now AND deleted_at IS NULL
                  ORDER BY send_after, id LIMIT 20 FOR UPDATE SKIP LOCKED)
     RETURNING id
     ```
     then `findMany` by those ids into `OutboxRowView`, in claim order.
   - **Per row, in claim order:** (a) `TenantDb.run`: §2.3's general checks, §2.4's recipient, `source.load`; a skip is written here and the row is done. (b) Outside any transaction (ADR-0010): QR PNGs, `renderMail`, `MAIL_SENDER.send(message)`. (c) `TenantDb.run`: write the result (§5.2).
4. Log one summary (§6). A centre that threw is logged and skipped; the run throws at the end if any centre failed or the mail server was unavailable, so `runTask` exits non-zero and the scheduler sees it.

### 5.2 Failure handling (`smtp-error.ts`, pure)

| Class | Recognised by | Effect |
|---|---|---|
| **accepted** | `send` resolved | `sent`, `sentAt`, `outcome` null |
| **rejected** | 5xx `responseCode` other than auth | `failed` / `rejected`. No retry: that address will not start working. |
| **temporary** | 4xx `responseCode` | `pending`, `sendAfter = now + backoff`, 5 min, 15 min, 1 h, 4 h; a fifth failure → `failed` / `retries_exhausted`. About 5 h 20 min in all. |
| **unavailable** | `ECONNECTION`, `ETIMEDOUT`, `ESOCKET`, `EDNS`, `EAUTH`, 535 | This row and the rest of the claimed batch → `pending`, `attempts − 1`, `sendAfter = now + 1 min`. The **whole run stops**. An outage burns no attempts and sends nothing; the 48 h rule is the only limit. |
| **no source** | no `NotificationSource` for the kind | `failed` / `no_source`, logged. A wiring bug must not retry forever. |
| **a bug while loading or rendering** | anything thrown in (a) or rendering | Treated as temporary with the same backoff, logged by `err.name` only. |

`SmtpMailSender`: nodemailer `pool: true`, `maxConnections: 2`, `connectionTimeout` and `greetingTimeout` 10 s, `socketTimeout` 30 s, `logger: false`, `debug: false`; closed in `onModuleDestroy`. A timeout stops the run (unavailable), so a live run never outlasts the 15-minute lease and its rows are never re-leased.

### 5.3 Idempotency
- **One row per event:** the unique dedupe key, `createMany({ skipDuplicates: true })`.
- **One worker per row:** `FOR UPDATE SKIP LOCKED` and the `sending` status, so overlapping runs and several replicas take disjoint rows.
- **A repeat only from a crash** between the server's accept and write (c), found by the lease. It carries the same `Message-ID`, which many mailboxes collapse. Accepted and recorded (ADR draft A).
- **Retries re-read the truth:** every attempt reruns §2.3, so a retry cannot deliver a confirmation of a booking cancelled in the meantime.

## 6. Concurrency, tenancy and privacy
- **Forced RLS:** the task never reads another centre: every step is its own `TenantDb.run(centreId, …)` as `bts_app`. The claim adds no centre filter; RLS is the filter, and a test asserts that A's context cannot claim B's rows.
- **Short transactions:** SMTP is never inside a transaction (ADR-0010).
- **Logs (NFR-11):** per run `NOTIFICATIONS_SENT { centres, sent, skipped, retried, failed }`; per failure `NOTIFICATION_FAILED { centreId, outboxId, kind, outcome, responseCode }`; per centre failure `NOTIFICATIONS_CENTRE_FAILED { centreId, reason: err.name }`. **Never** an address, subject, body, token, or `err.message` / `err.response`: SMTP errors quote recipients. So `logger.error`, never `errorWithCapture` with the error object, because Sentry would carry the message.
- **The QR token** exists only in the booking row, the customer's own answers and the outgoing message. No URL, no log.
- **Staff access:** no route exposes rows. `emailQueued` is the only read and is a boolean.
- **Audit:** the lead through `AuditService` like other rules. The row itself is its own record (status, attempts, `sentAt`, outcome).
- **Retention:** rows hold no personal data and are kept. GDPR anonymisation only needs the profile's e-mail nulled; that makes pending rows `no_address` (binding note, §7.5).

## 7. Seams and changes to existing code

### 7.1 The port (`src/notifications/notification-source.port.ts`)
```ts
export const NOTIFICATION_SOURCES = Symbol('NOTIFICATION_SOURCES')

export interface OutboxRowView {
  id: string; kind: NotificationKind; language: Language; recipientProfileId: string; payload: unknown; dedupeKey: string; createdAt: Date
}

export interface MailCentre {
  id: string; slug: string; name: string; timezone: string; currency: Currency
  /** Absolute, no trailing slash (§2.5). */
  origin: string
  logoUrl: string | null
  contact: { phone: string | null; email: string | null; addressLines: readonly string[] }
}

export interface MailContent {
  subject: string
  heading: string
  /** Plain text; escaped by the layout. */
  blocks: readonly MailBlock[]
  action: { label: string; href: string } | null
  /** Rendered as inline PNGs. The token never leaves this structure except as the image. */
  codes: readonly { caption: string; token: string }[]
  attachments: readonly { filename: string; contentType: string; content: string }[]
  caption: string | null
}

export interface NotificationSource {
  readonly kinds: readonly NotificationKind[]
  /** Reads under the tenant transaction. null = no longer true (§2.3): the row ends `skipped` / `stale`. Injects nothing. */
  load(tx: TenantTx, row: OutboxRowView, centre: MailCentre, now: Date): Promise<MailContent | null>
}
```
`MailBlock` is `{ kind: 'text'; text: string } | { kind: 'facts'; rows: readonly { label: string; value: string }[] }`. Later cards (credit, student status, memberships) add a source to the factory in `notifications-cron.module.ts`, and nothing else. This is the check-in reason-source pattern and the merge-step rule ("injects nothing", so the cron module provides it without the booking module).

### 7.2 The mail port (`src/notifications/mail/mail-sender.port.ts`)
```ts
export const MAIL_SENDER = Symbol('MAIL_SENDER')
export interface MailSender { send(message: MailMessage): Promise<void> }
```
`SmtpMailSender` is the only binding and the only importer of nodemailer (§8). Tests bind `FakeMailSender` (`test/utils/fake-mail-sender.ts`), which records messages and throws configured nodemailer-shaped errors. `createTestTaskContext` gains an optional provider-override argument. A later provider API is a new binding, no other change.

### 7.3 `watch_slot_free` (a defect in today's key)
Today the key is `watch_slot_free:<watchId>:<bookingId>`, and a move calls `notifyWatchers` with the moved booking's id. So a booking moved out of a watched evening, moved back, then cancelled writes **no second row**: the watcher is not told although the time is free. And after a move the row cannot say which time was freed, because the booking now sits elsewhere.
- **Key:** `watch_slot_free:<watchId>:<bookingId>:<version>`, the booking's `version` when freed. `FreedBooking` gains `version`; both callers have it. The order form `…:<watchId>:order:<orderId>` stays: an order expires once.
- **Payload:** bookings `{ watchId, bookingId, resourceId, startsAt, endsAt }`; orders `{ watchId, orderId }` (§2.3 reads the order's `expired` bookings, whose windows never change). Instants are not personal data. A `bookingId` row with no window is the old format: `stale`.
- Update `watches.e2e-spec.ts`, `booking-move.e2e-spec.ts` and `booking-foundations.e2e-spec.ts`.

### 7.4 Merge (`src/booking/merge/booking-profile-merge.ts`)
The step moves pending rows and now also writes the survivor's language: read `customerProfile.language` for `survivorId`, then `updateMany({ …, data: { recipientProfileId: survivorId, language } })`. A pending row of a duplicate with no e-mail then reaches the survivor's address. The survivor's `reminderEmails` stands. `merge.e2e-spec.ts` gains a case.

### 7.5 Later cards (binding notes)
- **Every new kind:** a `NotificationSource`, cs and en copy, rows with ids, instants and amounts only.
- **customer-data-gdpr:** anonymisation nulls `emailNormalized`; `reminderEmails` belongs in the export.
- **payments:** the confirmation's "zaplatíte na recepci" line branches on the order's real payment; no line may promise a refund until refunds exist.
- **student-status:** drops the "zákaznice dostane e-mail" caption's gendered wording when it adds the row (mockup line, not in the app).
- **Import (XC-27):** imported future bookings get reminders; `imported_history` never. The worker has no import-specific path.

### 7.6 Moved file
`src/booking/outbox/outbox.ts` → `src/notifications/outbox.ts`: every later card needs `outboxRow`, and `booking-public-surface` forbids reaching it where it is. Imports only; no behaviour change.

## 8. Dependency-cruiser rules (`api/.dependency-cruiser.cjs`, T1)
- **`notifications-core-generic`**: from `^src/notifications/(?!cron/notifications-cron\.module\.ts$)` to `^src/(booking|customer-desk|sales|pricing|catalogue)/`. Only the root module wires sources.
- **`mail-layout-pure`**: from `^src/notifications/mail/(mail-layout|mail-html|smtp-error)\.ts$` to `^(src/|generated|node_modules/@nestjs|node_modules/@prisma|node_modules/nodemailer)`.
- **`nodemailer-only-in-smtp-sender`**: from `^src/(?!notifications/mail/smtp-mail-sender\.ts$)` to `^node_modules/nodemailer`.
- **`booking-mail-rules-pure`**: from `^src/booking/notifications/booking-mail-(rules|copy)\.ts$` to `^(src/(?!notifications/notification-source\.port|booking/bookings/booking-status)|node_modules/@nestjs|node_modules/@prisma)`.
- **Widen `booking-public-surface`** (not `-desk`): `notifications/booking-mail\.source`, `cron/booking-reminders\.task`.

## 9. Seed (`api/prisma/seed/notifications.seed.ts`, last in `index.ts`; T5)

Runs on dev, test and local only, like all seeds. Idempotent: bookings have fixed ids, and every run **resets its own rows** to `pending` (`attempts 0`, `sendAfter` and `createdAt` = now, reminders deleted) so the evidence can repeat. Real causes produce the rest. A seed run writes only to Mailpit, because the addresses are `example.com` and `SMTP_HOST` is local.

| Story | Data | Result after `notifications-send` |
|---|---|---|
| Eva (cs) tomorrow 18:00 | Eva Svobodová's confirmed booking on a resource free at that time in the existing seed (never one of the sold-out days' courts), `createdAt` 3 days ago, e-mail set if she has none; `booking_confirmed` row | Czech confirmation, jih look, QR, `.ics` |
| John Smith (en) tomorrow 18:00 | **new** desk profile at jih (`language en`, `john.smith@example.com`, `PEOPLE_IDS.johnSmith`), same shape on another court | English confirmation, jih look |
| Reminders | the two above | after `booking-reminders` with the lead raised to 48 h (or after 18:00 today): one reminder each, in their languages |
| Closure | the two existing `resource_closure` rows; Martin Krátký gets an e-mail if he has none | two e-mails |
| Sever look | **new** one Tennis booking for `severCustomer` (`language en`, EUR) with its row | yellow accent, English, EUR; the name as text when it has no logo |
| No address | **new** one desk booking for the seeded walk-in (no e-mail) with its row | `skipped` / `no_address`, no e-mail |
| Expired | the existing `trustedStaleHold` | a real `booking_expired` row from `booking-holds-expire`, then its e-mail |

Cancelled and moved e-mails come from real flows in the evidence (T3), not from seeded rows: their rows are one API call away and prove the causes. `index.ts` already counts `notification_outbox`; two runs give identical counts.

## 10. Web (strict)

**Rules** (`web/src/features/booking-rules/`): `ReminderCard.tsx` under the hold card, per G-N1, in `BookingRulesForm.tsx`, using the existing `AutosaveCell` and schema (0–168). **Profile** (`ProfileView.tsx`): the reminder row above marketing, autosaved like marketing, hidden at lead 0. **New customer** (`newCustomer.schema` dialog): one caption. No new route, no new query.

### 10.1 Existing copy that can now promise e-mail (cs + en; the web tasks change exactly these)
| Where | Today | Becomes | Condition |
|---|---|---|---|
| `ConfirmedView.tsx` (remove the "while e-mail is not sent" comment) | nothing | "Potvrzení posíláme na {{email}}." / "We're sending the confirmation to {{email}}." | `emailQueued` and the profile has an e-mail. |
| `booking.watch.note` | "Termín tím nedržíme: kdo dřív rezervuje, ten hraje." | "Když se něco uvolní, pošleme vám e-mail. Termín tím nedržíme: kdo dřív rezervuje, ten hraje." / "If a time opens up, we'll e-mail you. Watching does not hold a time: whoever books first plays." | always (the mockup's own wording) |
| `booking.watch.signInNote` | "Hlídat můžete po přihlášení." | "Kdyby se něco uvolnilo, pošleme vám e-mail. Hlídat můžete po přihlášení." + en | always |
| `closure.affected_*` (4 plural forms + en) | "… Zůstane platná a recepce ji uvidí k přesunutí." | same + " Zákazníkům s e-mailem dáme vědět." / " Customers with an e-mail will be told." | always. The words "s e-mailem" are the promise: a desk profile without one gets nothing. |
| Scanner and kiosk captions "… z e-mailu nebo aplikace" (check-in T8, T9) | already written | unchanged; true from now on | none |
| `docs/testing-guide.md`; `docs/html/files/mockups.html` notes "left out until notifications sends e-mail" (lines near the G18 and G41 states) | | gap drawing updates the note; the guide gains the mail section (T5) | |

**Stays out:** "upozorníme e-mailem" on credit, "dostane e-mail před vypršením" on student status, membership reminders. Their rows do not exist. No cancellation or move dialog gains a promise: nothing asks for one.

### 10.2 Deviations (each gets its strict-mode line in the running notes)
- **D1** `screen-account-profile` draws "Připomenutí 24 h před rezervací" with a fixed 24: the app shows the centre's lead ("Připomenutí {{hours}} h před rezervací"), which is what the system does.
- **D2** The same list's "Konec studentského statusu a členství" stays out until those e-mails exist (NOT-2).
- **D3** The confirmed page says "posíláme", not the mockup's "poslali": the worker sends within a minute, so "poslali" would be untrue at that moment.

### 10.3 Gap drawings (the orchestrator draws them with `/generate-mockups` in gap mode)
Before T3:
- **G-N3** `screen-email-confirmation`: phone-width and 600 px, jih (logo, teal), one court, QR, button, footer.
- **G-N4** The same with two courts and two codes; sever (yellow accent, dark text on the button by the R1 rule, no logo: the name as text).
- **G-N5** `screen-email-notice`: one layout, frames for reminder, cancelled with a fee, moved (Nově / Původně, price change), expired, closure, watch. Each in cs; one frame in en.

Before T7:
- **G-N1** The "Připomenutí" card on `screen-admin-booking-rules` under the hold card: the cell "24 h před začátkem" with the existing autosave states (loader → check, X with tooltip) and the caption "0 = bez připomínky. Zákazník si připomínky může vypnout v profilu." Phone width too.
- **G-N2** The caption on the new-customer dialog's e-mail field (`screen-reception-customer-search`'s "E-mail (nepovinné)"): "Bez e-mailu nepřijde potvrzení ani připomínka."

## 11. Tasks

At most 3 in parallel. Phase A: T1. Phase B: T2 ∥ T4. **Gap drawings G-N3–G-N5.** Phase C: T3. Phase D: T5 ∥ T6. **Gap drawings G-N1, G-N2.** Phase E: T7. Phase F: QE. Each task appends to the LOCKED plan's `## Implementation notes (running)` as it works and commits from a private index. **Per-task gate:** `npm run ts:check`, `lint:check`, `knip` in the touched workspace plus the touched test files; the full `node scripts/verify.mjs` (and `npm run test:e2e:pg` in `api/`) at each phase end.

**Tokens:** as the calendar design §12 (`tok`, `$ADMIN`, `$REC`, `$CUST`, `J='-H "Host: jih.localhost"'`, `S='-H "Host: sever.localhost"'`). **Mail:** `M=http://127.0.0.1:8025/api/v1`; `curl -s "$M/search" --get --data-urlencode 'query=to:"test-customer@example.com"' | jq '.messages[0]|{ID,Subject,From}'`; `curl -s "$M/message/<ID>" | jq '{Subject,From,ReplyTo,HTML,Text,Inline,Attachments}'`. **Worker in dev** (in `api/`): `node -r ts-node/register -r dotenv/config src/cron/notifications-send.ts`.

**T1 (api-dev): schema, ERD, config, ports, moved file, watch key.**
- Files: `api/prisma/schema.prisma` + migration (§3.1, §3.2); `docs/erd.md` (§3.3, `Last updated`); `src/config/{schema.ts, app-config.service.ts}`, `.example.env`, `test/config/.env.test` (§4); `src/notifications/outbox.ts` (moved, §7.6) and every importer; `src/notifications/notification-source.port.ts`, `src/notifications/mail/mail-sender.port.ts`; `src/booking/watches/watch-notify.ts`, `src/booking/bookings/hold-expiry.service.ts`, `src/booking/desk/booking-move.service.ts` (§7.3); `api/.dependency-cruiser.cjs` (§8); `package.json` (`nodemailer`, `qrcode`, types).
- Interfaces: §7.1, §7.2; `AppConfigService.mail: { host, port, secure, user, password, from, requireTls }`.
- Tests: `booking-constraints.e2e-spec.ts` (the two CHECKs); `tenancy-invariants` green; `watches.e2e-spec.ts` (new key and payload; moved out, back, cancelled → two rows; order form unchanged); config: stage without `SMTP_HOST` fails boot.
- Accept: drift check empty; seed twice → identical counts.
- Evidence (psql, real stack): `\d+ notification_outbox`; `select reminder_lead_hours from centre_settings` → 24; `UPDATE centre_settings SET reminder_lead_hours = 200` → CHECK violation; `bts_app` without `app.centre_id` reads 0 outbox rows.

**T2 (api-dev; after T1): the worker.**
- Files: `src/notifications/cron/{notifications-cron.module.ts, notifications-send.task.ts}`, `src/notifications/{outbox-claims.ts, mail-centre.reader.ts}`, `src/notifications/mail/{smtp-mail-sender.ts, smtp-error.ts}`, `src/cron/notifications-send.ts`, `test/utils/fake-mail-sender.ts`, `test/create-app.ts` (override argument), `test/notifications/{notifications-send.e2e-spec.ts, smtp-error.e2e-spec.ts}`, `test/pg/notifications-claim-concurrency.e2e-spec.ts`, `test/config/jest-e2e-pg.json`, `api/test/logging/logging-pii.e2e-spec.ts` (or its current home).
- Interfaces: `claimBatch(tx, now, size): Promise<OutboxRowView[]>`; `leaseLapsed(tx, now)`; `settle(tx, id, result, now)`; `classifySmtpError(err): 'rejected' | 'temporary' | 'unavailable'` (pure). `centreMailHost(centre, baseDomains, env)` beside `webOriginOf`.
- Tests (test source with a stub kind): §5.1 order; each §5.2 class and its status, attempts, `sendAfter`; backoff steps (frozen clock); unavailable stops the run with attempts unchanged and later rows released; lease return and `attempts ≥ 5` → failed; too late at 48 h ± 1 min; no address; merged recipient followed; a suspended centre's rows untouched, then sent after reactivation when young and `too_late` when old; a centre that throws does not stop others and the run throws at the end; round-robin fairness (two centres, one with 100 rows); Message-ID stable across retries; `skript`'s name in From stays one header; no PII: spy logger output contains no address, subject or `err.message` even when the fake throws an error quoting an address. pg: two concurrent claims return disjoint rows.
- Evidence: an empty source set, real stack: insert a row via psql → `notifications-send` → `failed` / `no_source`, with the log line carrying ids only. With `SMTP_PORT` pointing at a closed port and a row of a real kind: the run exits non-zero, `attempts` unchanged, row `pending`.

**T3 (api-dev; after T2, G-N3–G-N5): layout, content, all seven kinds.**
- Files: `src/notifications/mail/{mail-layout.ts, mail-html.ts, render-mail.ts}`, `src/booking/notifications/{booking-mail.source.ts, booking-mail-rules.ts, booking-mail-format.ts, booking-mail.copy.ts}`, the source factory in `notifications-cron.module.ts`, tests `test/notifications/{mail-layout.e2e-spec.ts, booking-mail.e2e-spec.ts}`, `test/booking/ics.e2e-spec.ts` if the moved case needs one.
- Interfaces: `renderMail(content, centre, palette): Promise<RenderedMail>`; `BookingMailSource implements NotificationSource`; `isStillTrue(kind, facts, now)` per §2.3, pure.
- Tests: each kind in cs and en: subject, heading, every §2.7 line; each §2.3 rule, both sides (frozen clock); multi-court confirmation has N inline PNGs, one `.ics` with N `VEVENT`s, and one e-mail; QR decodes to `qrToken` (assert through `qrcode` matrix equality); moved `.ics` keeps `UID`; DST day and 24:00 end render correctly; XC-19: `skript` escaped in HTML and text, and a resource named `<b>x</b>`; fee 0 has no fee line; sever is EUR; no name anywhere; palette values traced to `derivePalette`; a watcher's second row within 15 minutes skipped and at 16 sent.
- Evidence (`$J`, `$CUST`): the booking §11 confirm flow → worker → Mailpit shows "Rezervace potvrzena: …", From `Sportcentrum Jih <no-reply@…>`, Reply-To the seeded contact, an inline PNG, `.ics` attached. The PNG proves the code: read `qrToken` from `GET /me/bookings/<id>` as `$CUST`, render it with `qrcode` and the same options, and compare bytes with the inline part (`$M/message/<ID>/part/<PartID>`); `POST /reception/check-ins/lookup {"qr":"<token>"}` as `$REC` finds the booking. Cancel it with the fee preview → "Rezervace zrušena". Desk move as `$REC` → "Rezervace přesunuta" with Nově / Původně. `$CUST` with Sever → English, yellow, EUR. Watch as `test-customer-watch`, cancel as another customer → the watcher's e-mail, link opens the day. Paste results.

**T4 (api-dev; after T1): reminders, settings, toggle, merge.**
- Files: `src/booking/notifications/booking-reminders.ts`, `src/booking/cron/{booking-reminders.task.ts, booking-cron.module.ts}`, `src/cron/booking-reminders.ts`; `src/booking/rules/{booking-rules.dto.ts, .mapper.ts, .service.ts}`; `src/customer/{me.dto.ts, me.mapper.ts, me.service.ts}`; `src/booking/merge/booking-profile-merge.ts`; `api/openapi.json`; tests `test/booking/booking-reminders.e2e-spec.ts`, `booking-rules.e2e-spec.ts`, `test/customer/me*.e2e-spec.ts`, `test/customer-desk/merge.e2e-spec.ts`.
- Interfaces: `BookingReminders.writeDue(tx, centre: { id; timezone; lead }, now): Promise<number>`.
- Tests: §2.6 each rule: window edges; lead 0; booked inside the lead; moved inside the lead; moved earlier, then a new reminder for the new start; opted out; two courts same start → one row; two starts → two rows; imported yes, `imported_history` no; repeat run writes nothing; suspended skipped; merge writes the survivor's language. Rules: 0 and 168 accepted, −1 and 169 → 400, absent unchanged, audit entry. Profile: toggle and lead in the answer; another customer's profile unreachable. 401, 403 per §11.1.
- Evidence (`$J`, `$ADMIN`, `$CUST`): `PUT /booking/rules` with `reminderLeadHours: 48` → 200; `booking-reminders`; psql lists Eva's and John's rows; `notifications-send` → Czech and English reminders in Mailpit; `PATCH /me/profile {"reminderEmails":false}` as `$CUST`, re-run → none for that customer; restore 24.

**T5 (api-dev; after T3, T4): seed, loop, guide.**
- Files: `api/prisma/seed/notifications.seed.ts`, `seed/index.ts`, `seed/people.ids.ts`, `seed/customers.seed.ts` (John Smith, e-mails); `api/scripts/notifications-loop.mjs`, `package.json` script `notifications:loop` (runs both tasks every 30 s, dev and live copy only); `docs/testing-guide.md`; `.wiki` lines reach `/wiki-sync` through the report.
- Tests: `test/notifications/seed.e2e-spec.ts` (twice → same counts; rows reset).
- Evidence: fresh seed → loop → Mailpit holds exactly the §9 table; psql `select status, outcome, count(*)` shows `no_address` for the walk-in. Then the guide: where to look at Mailpit on the live copy (`http://127.0.0.1:8025`).

**T6 (api-dev; independent): Keycloak e-mail theme.**
- Files: `keycloak/themes/bookthesport/email/{theme.properties, messages/messages_cs.properties, messages/messages_en.properties}`, `keycloak/realm-export.json` (`emailTheme`); `.wiki` note on the production realm checklist through the report.
- Tests: `e2e/web/specs` existing sign-up and reset specs keep passing with the new subjects (update their expected strings).
- Evidence: sign-up and "Zapomenuté heslo" with `ui_locales=cs` and `en` on the running realm (apply `emailTheme` with the admin API, never recreating the container from a worktree) → Mailpit shows each in its language with §2.7's subjects. **If the reset e-mail ignores the page language** (Keycloak resolves the locale itself): write it in the notes and report it as an open question against NOT-3. No api change here: `src/identity/` may not write Keycloak users (`identity-reads-keycloak-users-only`).

**T7 (web-dev; after T4, G-N1, G-N2): settings and copy.**
- Files: `web/src/features/booking-rules/{ReminderCard.tsx, BookingRulesForm.tsx, bookingRules.schema.ts, useRulesForm.ts, bookingRules.saved.ts}`, `web/src/features/account/ProfileView.tsx`, `web/src/features/checkout/ConfirmedView.tsx`, the booking watch components, the catalogue closure caption, the new-customer dialog, `web/src/i18n/locales/{cs,en}/translation.json`; tests beside them.
- Interfaces: generated `reminderLeadHours`, `reminderEmails`.
- Tests: RTL + MSW: autosave states of the cell; 0 and 168, 169 refused; toggle saves and reverts on error; row hidden at lead 0; the hours in its label; confirmed line shown only with both conditions; watch and closure copy; a 44 px target on the toggle; no hardcoded strings.
- Evidence: `agent-browser` real login as `test-centre-admin` (with its code): set 48, reload, it stays; as `test-customer`: the profile shows "Připomenutí 48 h před rezervací", toggle off, reload, off; book and see "Potvrzení posíláme na test-customer@example.com" then the e-mail in Mailpit; restore 24. The 8-item checklist per screen.

**QE (quality-engineer, phase end).** The spec's NOT-1 and NOT-3 lines and the card's seed lines on the real stack with real logins. Regression `e2e/web/specs/notifications.spec.ts` on `e2e/web/support/mailpit.ts` (extend it with `From`, `Inline` and attachment reads): confirm → e-mail with QR and `.ics`; cancel; desk move; watch; closure; a Czech and an English customer; a desk profile with no e-mail gets none. Duplicate check: run the worker twice, one e-mail. Suspended centre: suspend `sever`, cause nothing new, run, no e-mail; reactivate, row sent. `skript` confirmation renders its name as text in Mailpit's HTML view. Device: none (no mobile surface beyond the generated client).

### 11.1 Security test plan
- **Routes:** `PUT /booking/rules` as reception → 403, customer → 403, no token → 401 (existing cases gain the field). `PATCH /me/profile` no token → 401; foreign centre host → that centre's own profile only.
- **Whitelist 400s:** `status`, `attempts`, `outcome`, `sentAt` on rules; `reminderLeadHours` on `PATCH /me/profile`; a string or float lead; a non-boolean toggle.
- **Tenant:** a claim with A's context returns nothing of B's (asserted on rows); a payload's `bookingId` from another centre (crafted row) is unreadable under RLS → `stale`, never another centre's data in the e-mail.
- **Header injection:** a centre name with CRLF stays one `From` and one `Subject`; a `contactEmail` that fails validation yields no Reply-To and still sends.
- **HTML injection (XC-19):** centre, activity and resource names with `<script>`, `"`, `&` are escaped in HTML; the text part is untouched text.
- **PII in logs:** §6's assertion on send, on a rejection whose message quotes the address, and in `logging-pii.e2e-spec.ts` for the profile change. No token, address or subject in any log line or `outcome`.
- **Secrets:** `SMTP_PASSWORD` never in logs; `logger: false` asserted on the transport options.
- **Links:** built only from config and the centre row, never from a request or payload (hosts asserted).

## 12. The cases most likely to bite

| Case | What happens | Where |
|---|---|---|
| **Duplicate send** | Two runs overlap: `SKIP LOCKED`, disjoint rows. A cause retried: unique key, no second row. A crash after accept: one repeat, same `Message-ID`, accepted. A retry after a timeout whose mail did arrive: same. A reminder after a same-day confirmation: excluded by the created-after rule. | §5.3, §2.6 |
| **Merged customer** | Pending rows move to the survivor with the survivor's language. A `sending` row returned by lease follows `mergedIntoId`. Address read at send, so a duplicate with no e-mail reaches the survivor's. A row already `skipped` / `no_address` stays skipped. Bookings moved with the merge are found by id. | §2.4, §7.4 |
| **Desk profile with no e-mail** | Row written, `skipped` / `no_address`, no log noise. Reception's caption says so at creation. An address added later does not resend. QR stays available at the desk by name (CHK-3). | §2.4, §10 |
| **Cancelled, then rebooked slot** | Each booking and order has its own id, so its own rows. A late retry of the old confirmation is `stale`. An old reminder is `stale`. A watcher's mail for a time taken in the meantime is `stale`. An expired hold rebooked by the same customer is `stale`. | §2.3 |
| **Moved twice in a minute** | Revisions are different rows; only the latest is sent, and it shows the current time. Moved away, back, cancelled: the watcher is told each time it frees (§7.3 fixes today's key). | §2.3, §7.3 |
| **Suspended centre** | Task skips it; nothing is claimed, no reminder written. Rows wait. On reactivation young rows go, rows over 48 h become `too_late`, so a month-old confirmation never arrives. A row claimed just before suspension still goes out within its run. | §5.1, §2.3 |
| **Mail server down** | Booking unaffected: only rows are written. The run stops at the first connection error, attempts unchanged, exit non-zero. Sends resume by themselves. 48 h later rows stop being worth sending. | §5.2 |
| **A rejected address** | `failed` / `rejected`, no retry. Asynchronous bounces are unknown without a provider (§16). | §5.2 |
| **Restoring a snapshot** | Outbox rows return to their snapshot status, so rows pending then can send again when under 48 h. Restore needs a suspended centre first, and the 48 h rule bounds it. Accepted. | ADR-0034 |
| **First deployment** | Everything queued so far is older than 48 h → `too_late`, not a flood. On the live copy too. | §2.3 |
| **Multi-court** | One confirmation, one expiry, one reminder per start; N QRs. Cancellations are per booking (a court is cancelled on its own), so N cancels mean N e-mails: true and simple. | §2.2 |
| **DST and midnight** | `localPartsOf`, `.ics` in UTC; 24:00 rendered. | §2.5 |
| **Wrong address typed at the desk** | The stranger receives a time, a court and a QR that needs reception or the kiosk to use, with no name. Accepted; fixed by correcting the profile. | §2.4 |
| **Centre with no contact e-mail, no logo, no address** | No Reply-To, the name as text, empty footer lines dropped. Closure copy omits the contact line. | §2.5, §2.7 |

## 13. Risks
- **Hosting has no cron yet** (open question): nothing sends in production until the entries exist. Mitigation: dev and live copy use `notifications:loop`; the first-live-centre checklist names both entries.
- **Deliverability with a single sender domain:** SPF, DKIM and DMARC are hosting's for `MAIL_FROM_ADDRESS`. Without them mail lands in spam regardless of this design (§16).
- **Reputation shared across centres:** one bad centre affects all. Acceptable at v1 volume; per-centre domains are a later change behind `MailCentre` and the port.
- **`FOR UPDATE SKIP LOCKED` under forced RLS:** works on PostgreSQL 17, provable only on real PostgreSQL; the pg suite covers it.

## 14. Questions for the owner
None. The spec, the mockups and existing ADRs settle everything that changes what is built; the calls below are recorded and overrulable.

### 14.1 Architect's calls (recorded, overrulable)
1. SMTP behind a port; one platform sending address with the centre's name and its Reply-To. No per-centre domains in v1.
2. TEN-5 for our own e-mails now (cheap, values exist); Keycloak's stay neutral until P2.
3. Rows older than 48 h are skipped, whatever the cause. Why 48: it covers an outage of a working day, and a booking e-mail older than that does more harm than good.
4. Five attempts over about 5 h 20 min; connection failures burn none.
5. **A watch gets at most one e-mail per 15 minutes.** BKG-16 says everyone gets an e-mail; several courts cancelled in a burst would otherwise send several identical mails, because the e-mail names the day, not the court. Overruling this removes one condition.
6. Reminder lead 0 = off; range 0–168 h; a sweep every 5 minutes.
7. No reminder for a booking made or moved inside the lead.
8. No customer names in e-mails.
9. QR in the reminder and the moved e-mail too, not just the confirmation (CHK-1 requires the confirmation only): one extra field, and they are the mails people open on arrival.
10. `.ics` on confirmation and moved; no cancel-`.ics`, no `METHOD:REQUEST` invites.
11. The closure's staff-written reason is not e-mailed.
12. Watcher blocked online gets no watch e-mail: they could not act on it (ADR-0064).

## 15. ADR drafts (draft, number at wiki-sync)
- **ADR-A — E-mail delivery: at-least-once from the outbox, truth checked at send.** `NotificationOutbox` rows are written in their cause's transaction (ids, instants, amounts only). `NotificationsSendTask` (every minute, ADR-0057) claims per centre under `TenantDb.run` with `FOR UPDATE SKIP LOCKED`, sends outside any transaction, and settles. Every attempt re-reads address, language, look and whether the e-mail is still true; older than 48 h is skipped. A crash after the server's accept repeats one e-mail with the same `Message-ID`. Temporary failures back off over 5 attempts; a connection failure stops the run without burning attempts. Logs hold ids and outcome codes, never the mail server's message. **Why:** a confirmation must not be lost, retries must not state old facts, and nothing personal should sit in the queue or the logs.
- **ADR-B — SMTP behind a port; one sending address.** `MAIL_SENDER` (`src/notifications/mail/mail-sender.port.ts`) has one binding, `SmtpMailSender`, the only nodemailer importer (depcruise `nodemailer-only-in-smtp-sender`). From is the centre's name at `MAIL_FROM_ADDRESS`; Reply-To is the centre's contact e-mail. **Implements:** NOT-1, TEN-5 for our own e-mails. **Why:** no provider contract exists, and centres need no DNS work; a provider API or per-centre domains is a later binding.
- **ADR-C — Notification sources.** `NOTIFICATION_SOURCES` (`src/notifications/notification-source.port.ts`): a module owning a kind supplies a source that injects nothing, takes the tenant `tx` and returns content or null. The notifications core imports no domain module (depcruise `notifications-core-generic`); only its cron root wires sources. Extends the ADR-0038 port pattern. **Why:** credit, student status and memberships add e-mails without touching the worker.

## 16. Open questions

**This card closes:**
- "Notifications must ship before the first live centre" (customer-booking): shipped; only the deployment entries remain.
- `booking_moved` and staff `booking_cancelled` written, not sent (calendar).
- RES-7's flag and e-mail contract, the e-mail half (`resource_closure`).
- "A desk profile without e-mail" (booking desk comment "notifications skips a profile without an e-mail").

**New:**
- **Deployment entries** for `notifications-send` (every minute) and `booking-reminders` (every 5 minutes), with the other cron jobs. Owner: hosting.
- **Sender domain:** `MAIL_FROM_ADDRESS`, SPF, DKIM, DMARC, the SMTP secret per environment, and Keycloak's `smtpServer` for production (joins the production realm checklist). Owner: hosting.
- **Bounces:** asynchronous bounces are invisible until a provider with webhooks exists. Owner: hosting.
- **Delivery visible to reception** (a line on the customer card or booking panel: "e-mail nedoručen"). Not in the spec; ask when a centre asks. Owner: design.
- **Whole-order cancellation e-mail**, if cancelling courts one by one proves noisy. Owner: design, when a centre asks.
- **`notification_outbox` retention:** rows hold no personal data; prune when volume says so. Owner: hosting.
- **Keycloak e-mails in the centre's look** (TEN-5, P2). Owner: centre-look.

**Unchanged:** "Support requests notify nobody" stays open: it needs a staff recipient, which NOT-1 does not ask for. Owner moves to platform-administration. "Invitation e-mails" copy stays with staff administration.

**Reassigned:** card seed lines "one cancelled, one moved" → real flows in T3's evidence and QE (§9); NOT-2 lines → their cards.

## Card update for `/wiki-sync`

- **Status:** Discovery → In progress when `/team-lead` locks the plan; link the LOCKED plan doc.
- **Mockup anchors:** add `screen-email-confirmation`, `screen-email-notice`, `screen-admin-booking-rules` (reminder card, G-N1) and `screen-account-profile` (Upozornění) once drawn. "No screens" no longer holds.
- **API surface:** replace with §4 (no new route; lead on `/booking/rules`; toggle on `/me/profile`). Drop `PUT /admin/settings/notifications` and `GET /dev/mail`.
- **ADRs affecting this feature:** drafts A–C once landed, plus ADR-0010, ADR-0033, ADR-0038, ADR-0057, ADR-0060, ADR-0064.
- **Binding invariants:**
  - A row holds ids, instants and amounts only; address, language after a merge, and look are read at send time.
  - Every cause writes its row in its own transaction with `outboxRow` and `skipDuplicates`.
  - SMTP never inside a transaction; every step in `TenantDb.run`.
  - Every attempt re-checks truth; a false or 48 h old e-mail is skipped, never sent.
  - No address, subject, token or mail-server message in any log or column.
  - Every string in cs and en, gender-neutral, no customer name, promising only what the system does.
  - Copy may promise an e-mail only when a writer and a source for it exist.
- **Also on `customer-booking`:** the invariant "e-mails are written to the outbox, not sent" is retired.
- **Seed lines:** as §9.
- **Deviations D1–D3 and gap drawings G-N1–G-N5:** as §10.
