# How to test BookTheSport yourself

This guide covers the copy that runs on your machine, which I keep refreshed as features land. It lists only what is built. When something new is ready to try, it gets a section here.

## 1. Before you start

- **Live copy.** Open `http://jih.localhost:4173` in Chrome or Edge. This is the demo centre "Sportcentrum Jih", in Czech.
  - Other centres: `http://sever.localhost:4173` (English, EUR) and `http://skript.localhost:4173` (a name with `<script>`, a security test).
  - Platform console: `http://platform.localhost:4173`.
- **Accounts.** Every test account's password is the same as its user name, for example `test-customer` / `test-customer`.
- **Staff sign-in needs a code from an authenticator app.** This is a one-time setup:
  1. In Google Authenticator, Microsoft Authenticator or 1Password, choose "Add account → Enter a setup key".
  2. Choose type **time-based**, then enter the key for each staff user below. The name can be anything.
  3. When Keycloak asks for a code, type the 6 digits the app shows.

  | User | Setup key (test value, dev only) |
  |---|---|
  | `test-reception` | `MJ2HGLLEMV3C25DPORYC25DFON2C24TFMNSXA5DJN5XA` |
  | `test-reception-refund` | `MJ2HGLLEMV3C25DPORYC25DFON2C24TFMNSXA5DJN5XC24TFMZ2W4ZA` |
  | `test-centre-admin` | `MJ2HGLLEMV3C25DPORYC25DFON2C2Y3FNZ2HEZJNMFSG22LO` |
  | `test-platform-admin` | `MJ2HGLLEMV3C25DPORYC25DFON2C24DMMF2GM33SNUWWCZDNNFXA` |

- **Customer accounts** need no code:
  - `test-customer`: a member (group Členové), with bookings.
  - `test-customer-trusted`: may pay at reception for anything.
  - `test-customer-limited`: too many late cancellations, so online booking is limited.
  - `test-customer-debt`: owes a no-show fee.
  - `test-customer-watch`: must pay in advance, and is watching a sold-out day.
  - `test-claimer`: has a desk profile waiting to be linked to the account.
- **Fresh demo data.** `cd api && npm run seed` resets the demo data. It is safe to run any time.
- **Dark mode.** The site follows your system theme, so switch the OS to dark mode to see the dark design.

## 2. What you can try now

### Public site and accounts (signed out, then as `test-customer`)

- [ ] The home page is in the centre's own look: logo, colours and the photo carousel. Arrows move the photos, and the press effect is subtle.
- [ ] Opening hours: "Celý týden" opens with an animation.
- [ ] "Navigovat" shows the map preview and opens directions.
- [ ] Footer pages: Obchodní podmínky, Provozní řád, Ochrana osobních údajů.
- [ ] "Přihlásit se" goes to the centre-styled Keycloak page. Try a wrong password, then the right one.
- [ ] As `test-claimer`, signing in asks you to link the existing desk profile.
- [ ] Profile shows name, phone and language, and editing saves with a toast. "← Domů" returns to the home page.
- [ ] Signing out, then opening `/profile`, goes back to sign-in.

### Staff area (`/admin`, as `test-centre-admin` with the app code)

- [ ] **Sporty a kurty:**
  - sports with their courts, surfaces and booking lengths;
  - add a sport or court, archive it, restore it;
  - add-ons, e.g. "Zapůjčení rakety".
- [ ] **Otevírací doba:**
  - weekly hours, seasons, public holidays;
  - closures: Kurt 4 next Wednesday 15:00–18:00 is seeded;
  - the closure dialog uses date pickers, and the picker opens quickly.
- [ ] **Ceníky** (price lists):
  - pick a sport, edit prices in the grid, add a time band or a surcharge (try "Svátky" = public holidays);
  - the preview on the right shows the price for a chosen time and group;
  - publish, replace a list from today, archive it;
  - a list that already has a replacement opens read-only.
- [ ] **Skupiny zákazníků** (customer groups):
  - Studenti, Členové, VŠ liga, Senioři 65+;
  - change a group's validity, and the preview shows how many members it affects;
  - archive and restore a group.
- [ ] **Pravidla rezervací** (booking rules):
  - hold time;
  - which sports and groups may pay at reception ("Upravit" dialogs);
  - cancellation fee tiers: add one, or try two tiers with the same hour to see the error;
  - the late-canceller rule (set it to 0 to switch it off).
- [ ] **Vzhled** (look): logo, colours, photos and texts of the public site.
- [ ] **Personál** (staff): invite a staff member, change a role.
- [ ] As `test-reception`: you see less in the menu, and the admin-only pages say "K této stránce nemáte přístup."

### Platform console (`http://platform.localhost:4173`, as `test-platform-admin` with the app code)

- [ ] List of centres, suspend and reactivate a centre, create a centre.
- [ ] The suspended centre `zapad` shows its "not available" page to customers.

## 3. Coming next (not testable yet)

- **Customer booking:** the booking calendar and time slots, several courts at once, checkout with pay at reception, the confirmation with QR codes, my bookings, and cancelling with fees. The server side is mostly done; the screens are being built.
- **Customer search and the customer card at reception.**
- **Reception calendar** and **check-in**.

## 4. If something looks wrong

- Tell me what you did and what you expected; a screenshot helps.
- "Centre not found" means you opened plain `localhost`. Use `jih.localhost`.
- If you're signed out unexpectedly after I restart Keycloak, sign in again. That is expected in dev.
- The "?" test-account list on the Keycloak sign-in pages is built from §1. When §1's accounts or keys change, update that list with it: run `npm run keycloak-theme` in `web/` and commit `keycloak/themes/bookthesport/login/bts-test-accounts.ftl` (a web test fails until you do).
