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
- **Desk reason** — why a booking needs the desk at check-in: unpaid, a document to verify, a benefit card to confirm. One evaluation serves the scanner, the arrivals list, the kiosk and the sweep (ADR-0072).
- **Kiosk** — an entrance tablet paired with a token for self check-in; it holds no staff session (ADR-0073).
- **Benefit use** — one booking's record of cards declared and confirmed, with the coverage per card frozen at declaration (ADR-0081).
- **Anonymised profile** — a profile whose person is a fixed label, with contacts and links gone and money rows untouched (ADR-0084).
- **Deferred release** — the 30 s a hold keeps after its page goes away, restored by the next read of the order (ADR-0122).
- **Tender** — how a sum was paid: card through the gateway, cash, the desk's terminal, credit, voucher. One `Payment` is one sum by one tender (ADR-0099).
- **The fake** — the local simulator of Comgate's documented API, `npm run fake:comgate`; `COMGATE_API_URL` is the only difference from the real gateway (ADR-0092, ADR-0098).
- **Prelive** — a centre status for a migrated centre: its staff can sign in and check, customers cannot, and every job skips it (ADR-0116).
- **Tombstone** — keyed hashes of an erased person's source id and e-mail, so a re-import does not bring them back (ADR-0118).
- **Sport preset** — one of 24 sports the system knows, with its icon and racket mark; it names what an activity is and never renames it (ADR-0132).
- **Custom sport** — an activity on no preset: a generic icon, and a racket switch for an admin, default off (ADR-0132).
- **Not saved by staff** — in an import, a number series or setting still on its untouched default, so the file may write it until staff save it.
- **Module** — one of eight parts a platform operator switches per centre: Rezervace, Permanentky a členství, Poukazy a slevové kódy, Kredit, Online platby, Studentský status, Benefitní karty, Check-in. Off hides and refuses, never deletes (MOD-1, ADR-0144, ADR-0146).
- **Entry code** — a customer's own QR code at a centre, `CustomerProfile.entryToken`, which reception scans to take an entry with no booking (ADR-0148).
- **Entry with no booking** — an `Attendance` with `bookingId` null: one entry off a pass, or a visit on a valid membership, taken at the desk (CHK-5).
- **Vypnuto, ale** — the console's line for an off module that still holds something, such as credit a refund put there after the switch (ADR-0150).
- **Dluh** — what is past due: it blocks online booking and is what the wallet totals; an amount due later reads "Nezaplaceno" (ADR-0156).
- **Imported void** — ending a pass, voucher or membership carried from the previous system with no money back (ADR-0154).
