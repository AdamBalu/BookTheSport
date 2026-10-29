# Handoff: a booking and management system for sports centres

**Paste this into a new conversation:**
> Read `C:\Users\devcors\Projects-local\booking-system-handoff.md` and follow it. Start with "The first session".

---

## The goal

A system for sports and leisure centres (courts, fitness, wellness, kids' clubs, camps) used by many centres at
once, each with its own look.

- **First goal: a sellable version 1 for centres that need no hardware.** That's padel, squash and tennis clubs,
  smaller halls and outdoor courts. Version 1 covers:
  - online booking,
  - online payments,
  - passes and credit,
  - QR check-in on a tablet at reception,
  - each centre in its own look.
- **Long term: everything CLUBSPIRE has built, feature by feature** (the roadmap below), then beat it on design,
  phones, and how fast a new centre gets started. The till, eKasa, turnstiles and the rest come when paying
  centres need them, through certified solutions and an installation partner, not from scratch.

Why: many reservation systems in Czechia and Slovakia are dated. The idea came from website redesign work (see
`redesign-playbook.md`): Centrum Viktoria (centrumviktoria.cz) runs its bookings on CLUBSPIRE at
`rezervace.centrumviktoria.cz:18443`.

**Competing cleanly:**
- Features aren't protected, but their code, texts, screens and brand are. Build from public information only.
- Don't copy their code, texts or UI, don't scrape or reverse-engineer their app, and don't get around their
  website's bot protection (clubspire.cz has it).
- Research comes from public pages, case studies, search results, and talking to centres that use it.

## Who I am and how to work with me

- **Adam.** Strong on the front end (React), learning the back end. I'm building a learning site that shows NestJS
  and Spring Boot side by side.
  - **Show the code for every mechanism you name.**
  - Keep replies short and hands-on.
- **I decide the technical choices.** Recommend one option, don't hand me a survey.
- **General rules, not special cases:** no fixes hand-picked for one item.
- **Usage:**
  - Check plan usage between big steps; at 80% of the weekly limit, commit, note what's left, and report.
  - No big fan-outs of agents without agreeing a budget with me first.
- **This product is mine, not DevCors's:**
  - Commit as `Adam Balušeskul <a.baluseskul@gmail.com>` (repo-local git config).
  - GitHub under my personal account `AdamBalu`, not the work account `AdamBaluseskul`. `gh auth switch` changes
    the active one; push this repo through `gh auth git-credential`, set in the repo-local config.
  - **No DevCors code, client names or internal material in this product.** The learning site
    (`C:\Users\devcors\Projects - Copy\backend-academy`) contains company code. It's fine for learning concepts,
    never as a source to copy from.

## Stack (decided)

- **Backend: Spring Boot 3**, with:
  - PostgreSQL, Flyway migrations, Spring Data JPA, Spring Security as an OAuth2 resource server;
  - OpenAPI for the API contract, Testcontainers for tests against a real PostgreSQL;
  - Java 21 or Kotlin, decided in the first session.
- **Front end: one Next.js app** (App Router, TypeScript), with three areas:
  1. **Public booking pages per centre.** The centre is recognised by its address (`rezervace.centrum.cz`, or a
     path while testing). The centre's look is applied on the server, so the page never flashes the wrong design.
  2. **The customer's account:** bookings, passes, credit, payments, family members.
  3. **Reception and admin:** calendar, customers, the till, settings.
- **Logins: Keycloak.** Customers, staff roles, two-factor login for staff. The tenant model is decided in phase 0.
- **Payments:**
  - Czech gateways (GoPay, Comgate) and/or Stripe.
  - **Card details never touch our servers.**
- **Mobile app later:** React Native (Expo) over the same API, plus an installable web app.
- **Local setup:** Docker Compose with PostgreSQL and Keycloak; one command to start everything.

**The one rule over all of it: business rules live only in Spring.** Prices, availability, payments, who may do
what. Next.js only shows and passes requests on; it never decides a price or whether a slot is free.

## One shared system for all centres (multi-tenant SaaS)

- **One deployment, one database, one Next.js app, one Keycloak for every centre.**
  - Each centre is a tenant with its own `centre_id`.
  - A new centre is a setting (a database row, a skin, a logo, colours), not a new installation.
- **Why:** one system to look after; every update, fix and feature reaches all centres at once; one set of
  servers, backups and monitoring.
- **What it demands:**
  - **A mistake reaches everyone:** tests, a test environment before every release, and a quick way to roll a
    release back.
  - **Data separation must be bulletproof:** enforced in the database (rule 1 below), never only in code.
  - **One centre on its own:** export and restore a single centre's data without touching the others.
  - **No noisy neighbours:** limits on how much one centre can ask for at once, and performance watched per centre.
- **Later, if a big chain needs it:** a separate deployment from the same code, as a more expensive option. Don't
  prepare for it now.

## Built in from day one (expensive to add later)

1. **Centres never see each other's data.** `centre_id` on every table, enforced by PostgreSQL row-level
   security, not by remembering a `where`:
   ```sql
   ALTER TABLE booking ENABLE ROW LEVEL SECURITY;
   CREATE POLICY own_centre ON booking USING (centre_id = current_setting('app.centre_id')::uuid);
   -- set per request, inside the transaction: SET LOCAL app.centre_id = '…'
   ```
2. **"Is this mine?" on every action**, not just "is someone logged in". A record is always looked up together with
   who's asking (centre, customer or role). A record that belongs to someone else answers 404, the same as one
   that doesn't exist.
3. **No double bookings, even under load.** The database refuses overlaps:
   ```sql
   CREATE EXTENSION IF NOT EXISTS btree_gist;
   ALTER TABLE booking ADD CONSTRAINT no_overlap EXCLUDE USING gist
     (resource_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (status <> 'CANCELLED');
   ```
4. **Money:**
   - The price is always calculated on the server.
   - Payment gateway notifications are checked by signature and processed once only, with a unique provider
     event id.
   - Refunds only for selected roles, always logged.
5. **Credit, passes and vouchers are money.**
   - A balance is a sum of ledger entries written in the same transaction as the booking, never a number you
     overwrite.
   - Voucher codes are long, random and single-use, with limited attempts at guessing.
6. **Personal data:**
   - Keep only what's needed. Children's data and health notes (camps) are the most sensitive.
   - Staff log in with two factors; every view and export of customer data is logged; exports for selected roles.
   - A GDPR processing contract with each centre; deletion on time.
7. **Secrets:** none in code or URLs. A secret store per environment, per-centre keys that can be replaced.
8. **Unpaid bookings expire**, so nobody can park every court without paying.
9. **Centres' own text is always escaped.** A centre never gets its own JavaScript, and its own CSS only in a
   fenced layer as a paid extra.
10. **Tests:**
    - an integration test for every booking and money rule;
    - visual checks of every skin on phone and desktop;
    - a security review before the first centre pays through it.

## Each centre its own look (design as data)

1. **Shared components** (calendar, booking steps, account, payment) never hardcode a colour, font or corner. They
   only read named values: `--surface`, `--text`, `--accent`, `--accent-contrast`, `--radius`, `--font-heading`…
2. **A few skins** (style families) designed once: e.g. *Clean*, *Sport*, *Handmade*, *Premium*. Each skin is one
   stylesheet in its own cascade layer, changing shapes, textures, headings and decorations, not just colours.
3. **A centre = a skin + its values:**
   - logo, 2–3 brand colours, a font pair from a curated self-hosted list, photos, wording;
   - stored in the database and inserted on the server as CSS variables;
   - colours checked for readability automatically (text on a light accent turns dark by itself).
4. **The same values in e-mails, PDF receipts and the app**, generated from one source (e.g. Style Dictionary).

The first centre costs the components and one skin; each next centre in an existing skin is about an hour.

## What CLUBSPIRE has (to complete in the first session)

From public sources, collected 2026-10-29. These are mostly the vendor's own marketing pages
([product](https://www.clubspire.cz/o-produktu), [Professional](https://www.clubspire.cz/o-produktu/professional),
[smart system](https://www.clubspire.cz/chytry-system), [wellness](https://www.clubspire.cz/vyuziti/wellness-strediska),
[health clubs](https://www.clubspire.cz/vyuziti/health-kluby),
[a case study](https://www.clubspire.cz/blog/sporstudio-prima-miluji-muzi-zeny-i-deti)):

**Confirmed modules and claims:**
- Reservations and web reservations, with automated reservations and payments.
- Access control: turnstiles and access systems, with express check-in.
- Point of sale (pokladna) and warehouse (sklad).
- Memberships (členství).
- Passes (permanentky): one pass can bundle several services (e.g. 5× squash + 1× sauna + 2× tennis), and its
  validity can be time-limited.
- Vouchers, deposits (zálohy), substitutes (náhradníci), cancellation fees (storno poplatky).
- A customer mobile app whose look can be set per centre (logo, colours, font).
- Group lesson booking from a phone, with pass and credit balance shown (an app built on Clubspire,
  [Nutrend World](https://fitness.nutrendworld.cz/?lang=cs)).
- Package tiers (e.g. "Professional"). Segments: fitness, wellness, health clubs, sports centres. 200+ centres.
  Built in Java, three-tier.

**Usual in the category, to verify for Clubspire:**
- Booking rules: price lists by time, day, season and customer group; opening hours and exceptions; recurring
  (season-long) bookings; resources that combine or split (one hall as two courts).
- Lessons and courses with coaches and capacities; kids' clubs and camps with sign-up forms and attendance.
- Customers: family accounts; company accounts and employee benefit cards (MultiSport and similar).
- Money: invoices and receipts; exports for accounting software (Pohoda, Money S3); eKasa for counter sales in
  Slovakia (Czechia has had no EET since 2023).
- Communication: e-mail and SMS notifications and reminders; newsletters.
- Reports for the owner: occupancy, revenue, passes sold.
- Operations: chains with several centres; staff roles and shifts; court lighting control; leagues and tournaments
  (squash, padel); loyalty programmes.

**First task:** turn this into `docs/features.md`. A table with: feature, what it does, who uses it (customer,
reception, owner), confirmed or to verify, phase, and whether it's in version 1. Ask me before treating anything "to verify" as a requirement. The
best source after public pages is a centre that uses Clubspire (Viktoria): ask what they use daily.

## Hardware: work with it, don't make it

Clubspire supplies hardware (turnstiles, the till). We don't compete by manufacturing; we work with what's on the
market and what centres already have:
- **Check-in without hardware first:** a QR code in the customer's phone, scanned at reception with a phone or
  tablet. That's enough for most courts and clubs.
- **Turnstiles and doors:**
  - Standard access controllers and readers (RFID cards, QR) that open a relay; the system says yes or no.
  - Installation through a local partner (an installer or distributor), not ourselves.
- **The till:**
  - Software in the reception area, a standard receipt printer (ESC/POS), and the bank's card terminal or tap-to-pay
    on a phone.
  - In **Slovakia** counter sales must go through **eKasa**: integrate a certified eKasa solution through its API
    rather than certifying our own. In Czechia there's no EET since 2023.
  - A centre can also keep its existing till at first and use our exports.
- **The honest promise isn't "it works with everything".** It's "we check your devices before you sign, and if
  something is closed, we name the cheap part that changes". By device:
  - **Card terminal:** standalone (amount typed in) always works; connected to the till only if the bank or maker
    publishes its till interface (otherwise another terminal from the bank, or tap-to-pay).
  - **Receipt printer:** ESC/POS, almost always fine.
  - **eKasa:** one with an API can be connected; a closed all-in-one register can't.
  - **Turnstiles** open on a relay signal; readers usually speak Wiegand or OSDP and can stay. A closed controller
    from the old supplier gets swapped (a few hundred euros); the turnstiles and readers stay.
  - **Customers' cards:** we only need the card number, so ordinary RFID cards stay. The exception is cards
    encrypted with the old supplier's keys: get the keys, or issue new cards.
- **How to check:**
  - a questionnaire before the sale (make and model, a photo of each device's label, card type, controller
    supplier, terminal bank, eKasa type);
  - a test bench of common devices (reader, controller, printer: a few hundred euros);
  - an installation partner who checks on site.
- **The local box:** a mini PC or Raspberry Pi at the centre talks to the devices locally and connects out to our
  system (no ports opened on the centre's network). That's the standard way for a cloud system to control local
  hardware.
- Verify from public sources which hardware Clubspire makes itself and which it resells or installs through
  partners. Most vendors in this market resell standard devices.

## Roadmap (every phase ends usable, tested, and reviewed where money or personal data are involved)

**Version 1 = phases 0–3, with QR check-in.** That's what we sell first, to centres without turnstiles or a till.
Phases 4–9 are the long road to Clubspire parity, built as paying centres need them. Alongside phase 1, talk to
ten centre managers (what they use, what they pay, what annoys them, what would make them switch); their answers
can reorder phases 4–9.

| Phase | What |
|---|---|
| 0 | Repos, CI, Docker Compose (PostgreSQL + Keycloak), Spring and Next.js skeletons, centres (tenants) with row-level security, logins and roles, the first skin |
| 1 | Core booking: resources (courts), opening hours, price lists, free slots, booking and cancelling, customer accounts, the reception calendar, QR check-in on a tablet, e-mails |
| 2 | Money: online payments (one gateway first), refunds, credit and deposits (ledger), cancellation fees, receipts and invoices |
| 3 | Passes (multi-service, time-limited), memberships, vouchers |
| 4 | Lessons, courses and coaches, capacities, substitutes and waitlists, recurring bookings, kids' clubs and camps |
| 5 | Reception: the till, the warehouse, daily closing, accounting exports, eKasa (Slovakia) |
| 6 | Access with hardware: turnstiles, card readers and controllers through the local box; court lighting |
| 7 | The mobile app (Expo) and the installable web app, both in the centre's look |
| 8 | Reports, chains of centres, company accounts and benefit cards, leagues and tournaments |
| 9 | Moving centres in: imports from old systems (CSV exports), an onboarding wizard, billing for the service itself |

Build the domain model first (centres, resources, slots, bookings, customers, ledger), and approve it before
phase 1.

## The first session

1. Read this file and `C:\Users\devcors\Projects-local\redesign-playbook.md` (section 5, booking systems).
2. Ask me only what's still open:
   - Java 21 or Kotlin;
   - a working name for the product;
   - the folder (suggested `C:\Users\devcors\Projects-local\<name>`, a new git repo under my personal identity) and
     a GitHub organisation for it;
   - Keycloak: one realm with a centre claim, or a realm per centre (recommend one).
3. Write `docs/features.md` (the table above), with version 1 marked.
4. Propose the domain model for version 1 (keeping room for the later phases) and phase 0 in detail; after my
   OK, build phase 0.

## Reference material

- `C:\Users\devcors\Projects-local\redesign-playbook.md`: how the website redesigns are done; section 5 covers
  booking systems.
- `C:\Users\devcors\Projects-local\cvc-kosice-redesign\`: a finished project of mine, with useful patterns:
  - design values as CSS variables (`web/src/styles/site.css`);
  - headless Chrome check scripts;
  - deploying over the web (`deploy/_deploy.php`, `web/scripts/deploy.mjs`);
  - a GitHub App instead of tokens that expire (`wordpress/cvc-novy-web.php`, part 3).
- Security lessons from real life: CVČ's own sign-up app shows everything not to do (personal data in a public
  CSV, scripts with no login, one secret in every URL, the database password in 19 files, SQL injection).
