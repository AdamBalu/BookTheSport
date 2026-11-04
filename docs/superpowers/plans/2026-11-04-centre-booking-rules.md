# Centre booking rules: top-up before booking, late-cancel deposit, settings tidy

Owner decisions of 2026-11-04. Risk: high (money rules, booking gate, schema). Fidelity: strict, owner tweaks as deviation lines below.

**Principle (binding):** don't overwhelm centres with settings. Every new setting is off by default with a working default value; essentials first; rarely used rules in one collapsed "Další pravidla" part of the relevant admin settings screen, one plain line each, autosaved per field (loader → check, X with tooltip).

## 1. Top-up before booking online (Sprint's rule)

Source: https://www.sprinttenis.cz/ under "Nový klient": "Minimální výše vloženého kreditu pro vytvoření rezervace musí být alespoň 600 Kč".

- `CentreSettings.topUpRuleMode` (`off` | `first_booking` | `every_booking`, default `off`), `topUpRuleMinor` (default 0, above 0 while on), `topUpRuleSince` (when `first_booking` was last turned on). Hand-SQL CHECK `centre_settings_top_up_rule`.
- `first_booking`: a customer who has not had a booking yet must have topped up at least X in total. "Had a booking": a booking that goes or went ahead (confirmed, checked in, completed) or an imported one, made before the rule was turned on or made online. Once they booked online they are never asked again; a desk booking alone does not meet it (the desk shows it). Total top-ups = what `credit_top_up` postings put on the customer's credit, net of their reversals.
- `every_booking`: every online booking needs at least X available credit (balance less live gateway reservations, as BKG-7's deposit).
- Needs Kredit: turning it on (or changing it) with Kredit off is 409 `TOP_UP_RULE_NEEDS_CREDIT`; with Kredit off a stored rule reads as off (off never writes a setting). Kredit's module reader adds `top_up_rule` (no count), so Kredit can't be switched off while the rule is on.
- Online hold and confirm: 409 `BOOKING_BLOCKED_TOP_UP` `[mode, requiredMinor, missingMinor]`, after the staff block, debt and BKG-7. The day/slots answers carry `me.blocked` with reason `top_up`. Desk bookings are never blocked; the customer card shows the rule's state.
- Web: the blocked notice says why and how much is missing, with a button to the wallet; after the top-up the return page offers "Zpět k rezervaci" to the same booking view.
- Demo sprint: `first_booking`, 600 Kč, top-up amounts 600 / 1 000 / 2 000 Kč and a custom amount.

## 2. Deposit after repeated late cancellations (Viktoria's rule)

Source, read 2026-11-04: https://www.centrumviktoria.cz/padel, section "REZERVAČNÍ SYSTÉM":

> "pokud si dvakrát uděláte rezervace, které nezrušíte nejpozději 24h předem, bude Váš profil zablokován a další rezervace Vám bude udělána jen pokud budete mít na recepci složený deposit ve Výši 1.500,-."
> "platnost složeného depositu je 1 rok od Vaší poslední evidované návštěvy areálu."

Storno fees on the same page and on https://rezervace.centrumviktoria.cz:18443/: 25 % under 24 h, 50 % under 12 h, 75 % under 6 h, 100 % not cancelled.

Mapping: this is BKG-7 as built (`CentreSettings.lateCancel*`): a strike is a cancellation that carries a fee, or a no-show; N strikes in the period block online booking while available credit is below the deposit; credit is the deposit and stays the customer's. No new mechanism. Demo victoria: count 2, period 365 days (the site names no period; a year matches the deposit's one-year validity), deposit 1 500 Kč, tiers 25 % / 24 h, 50 % / 12 h, 75 % / 6 h, no-show 100 %.

Not modelled: the site's other line "Minimální deposit pro umožnění online rezervací je 350,- Kč (neplatí při úhradě kurtu přes platební bránu)" would be rule 1's `every_booking` with a gateway exemption; not set for the demo (see notes).

## 3. Settings tidy

See "Settings moves" in the notes: every move old place → new place. No setting removed.

## Tests

api e2e (`test/booking/top-up-rule.e2e-spec.ts`): blocked, allowed, mode a once met, mode b, Kredit off, desk not blocked, top-up then book race; rules save and module reader. web: blocked notice, settings parts. Playwright: `e2e/web/specs/top-up-rule.spec.ts` at sprint.

## Implementation notes (running)

### Design decisions

- `first_booking` asks only a customer with no booking that counts: one that goes or went ahead (confirmed, checked in, completed) made before the rule was turned on, one made online, or an imported one. A cancelled booking does not count. "Once met, never asked again" holds through an online booking: once they booked online they are exempt, even if the amount is raised later. A desk booking made after the rule went on does not meet it; the desk shows the shortfall on the customer card.
- Topped up in total = the net of `credit_top_up` postings on the customer's own credit account (a voided test top-up takes itself back); bonus, refunds and opening balances are not top-ups. Read from the ledger, nothing written on a top-up or a booking (ERD Choice 132).
- `every_booking` reads available credit (balance less live gateway reservations), as BKG-7's deposit does.
- The check runs after the staff block, debt and BKG-7, at the hold and at the confirmation (`BOOKING_BLOCKED_TOP_UP [mode, requiredMinor, missingMinor]`); `me.blocked` carries `reason: top_up` with `topUpMode`, `requiredMinor`, `missingMinor`.
- Kredit off: the stored rule reads as off; a save that turns it on or changes it is 409 `TOP_UP_RULE_NEEDS_CREDIT`, a save that sends it as stored or turns it off passes. Kredit's module reader lists `top_up_rule` (no count), so the console refuses switching Kredit off while the rule is on.
- Web: turning the rule on with no amount saves a working starting amount (500 Kč, 20 €). The return to the booking is a per-tab sessionStorage entry, an hour fresh, only an app path; "Zpět k rezervaci" on the top-up's done page, the wallet one tap away.
- Viktoria needs no new mechanism: BKG-7 as built (strike = a cancellation with a fee, or a no-show; deposit = available credit). Demo victoria: count 2, 365 days, 1 500 Kč, tiers 25 % / 24 h, 50 % / 12 h, 75 % / 6 h, no-show 100 %, top-up amounts 350 / 1 000 / 1 500 Kč plus a custom amount (without top-ups the deposit could not be put on credit, even at the desk).

### Settings moves (plan §3)

Screen `/admin/booking-rules` (the only admin settings screen with rarely used rules; the others were reviewed and keep their layout):

| Setting | Old place | New place |
|---|---|---|
| Držet termín během platby (hold minutes) | card "Nezaplacená rezervace", left column, first | "Další pravidla", line 1 |
| Připomenout před začátkem (reminder lead) | card "Připomenutí", left column, second | "Další pravidla", line 2 |
| Kredit před rezervací online (new) | none | "Další pravidla", line 3 (shown only with Kredit on) |
| Více kurtů najednou (court limit and group overrides) | card, left column, third | "Další pravidla", right column, card unchanged |
| Opakovaná pozdní storna (BKG-7) | card, right column, second | "Další pravidla", right column, card unchanged |
| Kam vracet peníze po stornu | card, left column, last | right column, under "Storno poplatky" (stays up front) |
| Platba později, Check-in | left column | left column, first and second (up front) |
| Storno poplatky | right column, first | right column, first (up front) |

Reviewed, nothing moved: `/admin/products/credit` (two compact essential cards: top-up amounts; expiry and payout), the customers list's retention line, opening hours, price lists, customer groups, sports and courts, benefit cards, look, company and payments, staff, support access. No setting removed.

### Deviations

- Owner tweak (2026-11-04): "Další pravidla" has no frame in the mockups. A text disclosure with a chevron under the two columns, collapsed at first (remembered per device), with one caption naming the optional rules that are on ("Zapnuto: …"); open, a card of plain lines (hold, reminder, top-up rule) beside the court-limit and late-cancel cards, which keep their own cards because each holds several values or a list.
- Owner tweak: the top-up rule is one line, its mode a dropdown (Vypnuto / Před první rezervací / Před každou rezervací) and its amount a cell; the controls wrap under the label on a phone. Token `bookingRules.moreControlsWidth` 400 px.
- Owner tweak: the customer's blocked notice for the rule reuses the BKG-7 notice (G12) with its "Dobít kredit" button; the top-up's done page gains "Zpět k rezervaci" above a secondary "Zpět na kredit".
- Owner tweak: the customer card gains a card "Kredit před rezervací online" beside "Pozdní storna a nedostavení", in its shape.
- Demo fix: past demo desk bookings went to test-customer (a negative day index fell back to them), which made test-customer an existing customer at every demo centre. The index now wraps; sprint seeds no own booking for test-customer, so the rule asks them.

### Tradeoffs and open points

- Viktoria's booking system also says "Minimální deposit pro umožnění online rezervací je 350,- Kč (neplatí při úhradě kurtu přes platební bránu)": that is `every_booking` 350 Kč with an exemption when the court is paid on the gateway, which the rule does not have. Not set for the demo; a gateway exemption would be a new option.
- Viktoria's block has no stated period or expiry; 365 days matches the deposit's one-year validity. Staff can lift it on the customer card as before.
- The importer does not carry the top-up rule (it is a setting, not an entity); a centre sets it after the import.
- The wallet does not preselect the missing amount; the customer picks or types it.
