# Glossary

Domain terms of BookTheSport as the spec, the code and the UI use them. Landed only via `/wiki-sync`.

- **Due part** — one amount of an Order that falls due at a given time (now, at the booking's end, or an instalment date). An outstanding due part past its time is a debt (BKG-13).
- **Opening balance** — the single ledger transaction that brings an imported balance (credit, voucher value, debt, pass uses) into the system at cutover (XC-27).
- **Imported history** — a past booking brought in from a previous system (`origin = imported_history`): read-only and outside the double-booking check.
- **Cutover** — the instant a centre switches from its previous system; it separates imported history from imported future bookings.
- **Profile claim** — linking a walk-in or imported customer profile to a newly signed-up account; automatic only with a verified matching e-mail (ADR-0008).
- **Centre context** — the centre resolved from the request address (id, slug, name, status, currency, language, timezone, brand), served as `GET /centre-context` and as the boot script `/centre-context.js` (ADR-0009, ADR-0011).
- **Base design** — the owner's design language without any centre branding (`docs/design-language.md`); used when a centre has no brand or no centre resolves.
- **Desk profile** — a customer profile created by reception (walk-in) or by an import, with no login yet; claimed automatically only by a sign-up with the same verified e-mail (ADR-0008).
- **Onboarding** — the in-app first-visit step at a centre that creates the customer profile with phone, language and consents (ADR-0019).
- **Invitation** — the e-mail through which a new staff member sets their password and authenticator; the only way staff enrol a second factor (ADR-0017).
- **Centre look** — a centre's logo, accent and secondary colour and font pair; the api derives the full light and dark palette from it (ADR-0024).
- **accentInk** — the derived accent shade used for text, links, focus and selection marks, always readable on the page background (ADR-0024).
- **Terms version** — the number that grows each time a centre's terms text changes; a consent records the version the customer agreed to.
- **Price list (ceník)** — an activity's prices for a validity range: day sets × time bands × customer groups, plus surcharges; a draft until published, then immutable (ADR-0044).
- **Superseding draft** — a draft that changes a published list from a date on; publishing it closes or archives the predecessor (ADR-0044).
- **Default group (Všichni)** — the `automatic` customer group every customer belongs to; its price is the fallback for an empty cell (ADR-0045).
- **Surcharge (příplatek)** — an amount added for a time window, day set and court condition, such as floodlights; it never replaces a price (ADR-0048).
- **Quote** — the server's priced answer for a booking request; its lines, trace and fingerprint become the booking's price snapshot (ADR-0043).
