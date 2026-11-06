# How to test Book a Sport yourself

This guide covers the copy that runs on your machine, which I keep refreshed as features land. It lists only what is built. When something new is ready to try, it gets a section here.

## 1. Before you start

- **Live copy.** Open `http://jih.localhost:4173` in Chrome or Edge. This is the demo centre "Sportcentrum Jih", in Czech.
  - Other centres: `http://sever.localhost:4173` (English, EUR), `http://skript.localhost:4173` (a name with `<script>`, a security test), `http://vychod.localhost:4173` ("Bowling Východ", no racket sport) and `http://stena.localhost:4173` ("Boulder Stěna", no reservations; see "Centrum bez rezervací" below).
  - Platform console: `http://platform.localhost:4173`.
- **Accounts.** Every test account's password is the same as its user name, for example `test-customer` / `test-customer`.
- **Staff sign-in needs a code from an authenticator app.** This is a one-time setup:
  1. In Google Authenticator, Microsoft Authenticator or 1Password, choose "Add account → Enter a setup key".
  2. Choose type **time-based**, then enter the key for each staff user below. The name can be anything.
  3. When Keycloak asks for a code, type or paste the 6 digits the app shows. The sixth digit signs in by itself; the Verify button appears only if that hangs.

  | User | Setup key (test value, dev only) |
  |---|---|
  | `test-reception` | `MJ2HGLLEMV3C25DPORYC25DFON2C24TFMNSXA5DJN5XA` |
  | `test-reception-refund` | `MJ2HGLLEMV3C25DPORYC25DFON2C24TFMNSXA5DJN5XC24TFMZ2W4ZA` |
  | `test-centre-admin` | `MJ2HGLLEMV3C25DPORYC25DFON2C2Y3FNZ2HEZJNMFSG22LO` |
  | `test-platform-admin` | `MJ2HGLLEMV3C25DPORYC25DFON2C24DMMF2GM33SNUWWCZDNNFXA` |

- **Customer accounts** need no code:
  - `test-customer`: a member (group Členové), with bookings, 1 240 Kč of credit at Jih, a pass and a voucher.
  - `test-customer-trusted`: may pay at reception for anything. Owes 400 Kč from a played booking after every reseed, so online booking and buying are paused until it's paid or written off at reception. Holds Členství roční, ending in 7 days.
  - `test-customer-limited`: too many late cancellations, so online booking is limited.
  - `test-customer-debt`: owes a no-show fee, and holds 100 Kč of credit.
  - `test-customer-watch`: must pay in advance, and is watching a sold-out day.
  - `test-claimer`: has a desk profile waiting to be linked to the account.
  - `test-customer-erase`: has profiles at Jih and Sever, an upcoming booking and an unpaid fee; for trying Moje data.
- **Fresh demo data.** `cd api && npm run seed` resets the demo data. It is safe to run any time.
- **Dark mode.** The site follows your system theme, so switch the OS to dark mode to see the dark design. A mode chosen under Vzhled in the profile also carries over to the Keycloak sign-in pages when you sign in.

## 2. What you can try now

### Public site and accounts (signed out, then as `test-customer`)

- [ ] The home page puts booking first. Check:
  - the centre's name and tagline, then "Rezervovat" with one tile per sport: "6 kurtů" and "● Dnes N volných", or a muted "Dnes plno" / "Dnes zavřeno";
  - a whole tile, a muted one too, opens that sport's picker;
  - on a phone the photo comes after the tiles; on a wide screen it sits beside them and ends on the same line, up to 660 px tall;
  - an odd number of sports leaves no half row empty: the last tile takes the whole row;
  - on a very wide screen (2560 px) the page stops at the calendar's width and is centred, and the navigation stops or moves with it (below).
- [ ] The desktop navigation is a floating rounded bar at every desktop width, on the page's own edges and stopping at 2032 px on a very wide screen, centred on the same axis as the page. A phone keeps its bottom tabs.
- [ ] **Account button (desktop only):** the bar shows your name at this centre (a profile with no name shows the sign-in e-mail) and your credit here, also "0 Kč". A click goes to Profil, and the button shows as current there.
- [ ] Photos: the "1 / 3" counter and the arrows in the corner move the photos, and the press effect is subtle.
- [ ] One info card holds hours, address and contact (three columns on a wide screen). "Celý týden" opens with an animation, and "Navigovat" beside the map thumbnail opens directions.
- [ ] Documents close the page as quiet text links: Obchodní podmínky, Provozní řád, Ochrana osobních údajů.
- [ ] "Přihlásit se" goes to the centre-styled Keycloak page. Try a wrong password, then the right one.
- [ ] As `test-claimer`, signing in asks you to link the existing desk profile.
- [ ] Profile shows name, phone and language, and editing saves with a toast. "← Domů" returns to the home page.
- [ ] As `test-customer`, Profile shows "Skupina Studenti do 30. 6. 2027" under the name, on the accent tint. A customer with no verified status sees no such row. Ending within 14 days turns it to the warning tint; after it ends it reads "Studenti · platnost skončila …" in muted text with "lze obnovit na recepci". The status reminder e-mail goes out 14 days before a status ends.
- [ ] Signing out, then opening `/profile`, goes back to sign-in.

### Sport icons and the loader

- [ ] **Home tiles on `jih`:** each sport has its own icon in the tile: Squash, Badminton, Padel, Tenis, Beach volejbal, Nohejbal. A muted tile ("Dnes zavřeno") has its icon muted too. Nothing else in the tile moves.
- [ ] **Home tiles on `vychod`:** Bowling has its pins, and Minigolf, a custom sport, has the generic pennant.
- [ ] **Sport dropdowns:** the picker's sport (`/book`), the reception calendar's sport (`/calendar`) and the price lists' sport (`/admin/price-lists`) lead with the chosen sport's icon, and each option has its own.
- [ ] **The rally on `jih`:** in Chrome's DevTools, set Network to "Slow 4G". As `test-customer`, pick a time in `/book` and press "Pokračovat". The button shows a ball between two rackets while it waits.
- [ ] **The dots on `vychod`:** a customer with no profile there lands on "Dokončení registrace" after signing in, and `test-customer` is one until it finishes the form. With the same throttling, fill in the name, tick the terms and press "Dokončit registraci". The button shows three dots while it waits. Bowling and Minigolf have no price yet, so their picker says to book at reception and "Pokračovat" stays off.

### Your data (`jih`, Profile › "Moje data")

Deleting is final until `cd api && npm run seed` puts the seeded people back. A seed run cannot bring back a sign-in, so try "Smazat všude" only with an account you register yourself, never with a `test-*` account.

- [ ] **The section:** "Stáhnout moje data", "Odhlásit se", then "Smazat účet v tomto centru" and "Smazat všude" in red, and a caption saying what stays. Nothing mentions paying online or credit.
- [ ] **The copy:** as `test-customer-erase`, "Stáhnout moje data" shows a loader in the row and saves `book-a-sport-data-jih.json`. It holds this centre's data only: search it for "Sever" and find nothing.
- [ ] **Blocked:** "Smazat účet v tomto centru" names the upcoming booking with a "Moje rezervace" link and the fee as "300 Kč", and "Smazat" stays off. "Přihlášení zůstane, protože máte profil i v jiném centru." On a phone this is a bottom sheet.
- [ ] **Blocked by credit** (`test-customer`, "Smazat účet v tomto centru", without confirming): "Máte kredit 1 240 Kč. Nejdřív ho vyčerpejte, nebo se domluvte s recepcí." and "Smazat" stays off. With payout on (`PATCH /credit-settings`) the sentence ends "nebo si ho nechte vyplatit na recepci."
- [ ] **Blocked elsewhere:** "Smazat všude" lists both centres; Sportcentrum Sever shows its booking by name, with no link. "Dokud to nevyřešíte, nesmažeme nic."
- [ ] **A sign-in older than 15 minutes:** the dialog offers "Přihlásit se znovu" instead of "Smazat". After the password you are back in the same dialog.
- [ ] **Allowed:** register a new account at Jih. "Smazat účet v tomto centru" says "Tím zmizí i vaše přihlášení."; "Smazat" turns into "Mažeme…" and "Smazáno", then you are signed out on the home page with "Účet je smazaný i s přihlášením." Signing in with that account is refused.
- [ ] **The login stays:** register at Jih and Sever with one account, then delete at Jih: "Účet v tomto centru je smazaný. Přihlášení zůstalo." Signing in at Sever still shows the profile, and Jih asks to create a new one.

### Staff area (`/admin`, as `test-centre-admin` with the app code)

- [ ] **On a phone:** the links sit behind the menu button at the top right. The sheet marks the current page and holds sign-out; a link, Esc or the cross closes it. From 600 px up the bar or sidebar is as before.
- [ ] **On a desktop:** the sidebar stays in place while a long page scrolls (Audit log), and your name sits at the same spot at its bottom on every page. In a short window the links scroll between the logo and your name.
- [ ] **Sporty a kurty:**
  - sports with their courts, surfaces and booking lengths;
  - add a sport or court, archive it, restore it;
  - archive Squash or one of its courts: it stays, and the toast says how many bookings are still to come. Once none are, it archives, and the reception calendar still lists the sport, marked "(archivováno)", for its past days;
  - add-ons, e.g. "Zapůjčení rakety".
- [ ] **Otevírací doba:**
  - weekly hours, seasons, public holidays;
  - closures: Kurt 4 next Wednesday 15:00–18:00 is seeded;
  - the closure dialog uses date pickers, and the picker opens quickly.
- [ ] **Ceníky** (price lists):
  - pick a sport, edit prices in the grid, add a time band or a surcharge (try "Svátky" = public holidays);
  - type 480022323 in a price and save: the line under the grid says "Cena může být nejvýš 100 000 Kč."; type abc and it asks for a price like 300 or 12,50;
  - the preview on the right shows the price for a chosen time and group;
  - tap a group's column header (Studenti, not Všichni): "Vyplnit sloupec" with 20 % fills it from the Všichni prices, rounded to whole koruna (in a EUR centre such as sever, to cents), and the cells stay editable; a row with no Všichni price stays as it was, and the popover says how many filled prices it replaces;
  - publish, replace a list from today, archive it;
  - a list that already has a replacement opens read-only.
- [ ] **Skupiny zákazníků** (customer groups):
  - Studenti, Členové, VŠ liga, Senioři 65+;
  - change a group's validity, and the preview shows how many members it affects;
  - archive and restore a group.
- [ ] **Produkty** (`/admin/products`, in the menu under Pravidla rezervací):
  - tabs Permanentky, Členství, Poukazy, Slevové kódy, Kredit in a track as wide as the tabs; on a phone they scroll sideways inside the track and a row opens the editor as its own view, with a back button;
  - every field saves by itself: a turning loader, a check, or an X whose tooltip says why (try Limit použití 10 on `JARO20-7KQ4M2XP9T3H`, used 49 times, or Cena 480022323 on a membership, which names the limit of 100 000 Kč);
  - "Nová permanentka", "Nové členství", "Nový poukaz" open a dialog with the fields a product needs; VAT has nothing preselected;
  - a membership's "Období" is a number from 1 to 36 with "měsíců" in the field, in the dialog and the editor; only digits go in, and 37 reads "Zadejte počet měsíců od 1 do 36." A 6-month membership reads "6 měsíců" in the list and in the shop, and "Prodloužit o 6 měsíců · …" on the customer's page;
- "Zákazník si může zvolit začátek platnosti" on a pass and a membership, off by default; on, "Jak daleko dopředu" appears with 90 and "dnů" in the field, 1 to 365. A pass with "Do data" has the switch off and disabled, its tooltip says why, and picking a date turns it off. A voucher has no such switch;
  - "Nový kód": only the prefix is typed; the code is shown once created, with Kopírovat, and stays in the list;
  - Archivovat asks once. An archived product comes back with Obnovit under "Archivované"; an archived code does not.
- [ ] **Sporty a kurty, Sauna:** "Rezervuje se" is off, so the editor shows only that switch; Sauna is not in Ceníky, the pay-later dialogs, the court dialog or the customer's booking. On a sport with courts the switch is refused: "Nejdřív odeberte kurty." Permanentky and Poukazy are switches under Platba, each saving by itself.
- [ ] **Skupiny zákazníků, Členstvím:** Členové reads "Členstvím", "Zákazník koupí členství", "Podle členství". "Nová skupina" has it as the third choice, with no validity fields; editing such a group changes the name only.
- [ ] **Pravidla rezervací** (booking rules):
  - hold time;
  - which sports and groups may pay at reception ("Upravit" dialogs);
  - cancellation fee tiers: add one, or try two tiers with the same hour to see the error;
  - the late-canceller rule (set it to 0 to switch it off).
- [ ] **Vzhled** (look): logo, colours, photos and texts of the public site.
- [ ] **Personál** (staff): invite a staff member, change a role.
- [ ] As `test-reception`: you see less in the menu, and the admin-only pages say "K této stránce nemáte přístup."

### Customers at the desk (`/customers`, as `test-reception` with the app code)

- [ ] **Search:** "Zákazníci" in the menu, or `/` on any staff screen.
  - `nová`: results appear while you type, over the page, with the match marked;
  - `novak`: 8 rows and "Zobrazeno 8 z 14 · upřesněte hledání"; ↑ ↓ and Enter open a card;
  - `xyz123`: "Nový zákazník" creates a desk profile and opens its card;
  - paste `svobodova` and press Enter at once, as a scanner does: Eva's card opens, never a row of the previous search.
  - on a phone, `test`: the panel stays on screen, its rows scroll inside and "Nový zákazník" stays visible; in the new-booking dialog, the dialog scrolls so the field and the first results are on screen.
- [ ] **The card** of Eva Svobodová (search `svobodova`):
  - "Bez účtu · vytvořen na recepci …", the badges Studenti, Členové and Dluh 150 Kč;
  - the unpaid 75 % cancellation fee, two upcoming bookings, "Historie rezervací (5)";
  - the late-cancel card "2 z 2" and the note "Preferuje kurt 6".
- [ ] On Eva's card, try:
  - "Přidat" a note: it shows your name and today; its ⋯ deletes it after a confirm;
  - "Ověřit: Studenti" with a new expiry date: the Studenti row and badge update;
  - "Přidat do skupiny": Senioři 65+ says "Trvale";
  - "Zrušit omezení": the card then reads "Omezení zrušeno …";
  - the pencil edits name, phone and e-mail.
- [ ] Petr Dvořák (search `dvořák`) is blocked: a red banner with reason, who and when. "Odblokovat" lifts it; ⋯ → "Zablokovat online rezervace" asks for a reason.
- [ ] As `test-centre-admin`, ⋯ also offers "Povolit platbu později", and the Členové row can be removed.
- [ ] **The list** (`/customers`): "N zákazníků" under the title, then the table by surname with groups, debt, last visit and booking count.
  - under the table (under the cards on a phone) "1–50 z …", the arrows and the page numbers with "…" for a gap, 50 customers a page. Moving to a page goes up to the table and shows `?page=2` in the address; reload and Back return to it, a group shows as `?group=…` too, and a new search or group goes back to the first page. The search text never shows in the address: Back and reload keep it in this tab, a shared link does not carry it. `?page=9999` lands on the last page;
  - the group dropdown "Studenti" leaves Eva Svobodová and Jana Nováková; with `dvořák` typed as well, "Ve skupině Studenti nikdo neodpovídá „dvořák“" and "Zrušit filtr skupiny";
  - search `novak` in the field on a card, then "Celý seznam": the list opens with `novak` in its field and "14 zákazníků pro „novak“";
  - search `xyz123` in the list's field: no one matches, and "Nový zákazník" opens the dialog;
  - search `nikdo@example.com` the same way: the dialog has it in the e-mail field.
- [ ] **Duplicates and merge:** the banner "Našli jsme … možných duplicit" names Tomas Cerny and Tomáš Černý (same phone).
  - "Sloučit": Tomas Cerny has an account, so it stays (locked); the dialog lists what moves (Rezervace 2) and that it cannot be undone. "Sloučit profily" turns into "Sloučeno", then the toast, and the banner moves on.
  - Tomas Cerny's card now shows "Historie rezervací (3)". On a card, "Sloučit profily" sits on the duplicate notice and in ⋯.
  - "Není duplicita" dismisses a pair for good with a toast.
- Afterwards, `cd api && npm run seed` puts Eva, Petr and the Černý pair back.

### Customer data at the desk (`/customers`, with the app code)

**Anonymising is real and final on this copy.** Only `cd api && npm run seed` brings a seeded person back, and a customer you created yourself does not come back at all. Use Karel Starý, who is seeded for it.

- [ ] **"Exportovat"** (needs the Export permission): as `test-reception` the button is not there. As `test-reception-refund` it saves a CSV of the group the filter shows, or of everyone, with a toast counting the rows. With text in the search field, a caption says the text is not part of the export.
- [ ] **The period** (as `test-centre-admin`): under the list, "Neaktivní zákazníky anonymizujeme po [3 letech]. Příští běh: 1 zákazník". A longer period saves by itself with a check, and a reload keeps it. A shorter one first opens "Zkrátit dobu na …?" with the number of customers it would take; "Zrušit" leaves the period alone. As `test-reception` the caption is not there. Nothing is anonymised by choosing a period: that job runs only by hand on this copy. Set it back to 3 years afterwards.
- [ ] **The anonymise dialog** (as `test-centre-admin`, card of Karel Starý, ⋯ → "Anonymizovat zákazníka"): says what goes and what stays, and "Anonymizovat" turns into "Anonymizováno". As `test-reception` the item is not in the menu. ⋯ → "Stáhnout údaje zákazníka" saves the customer's copy for anyone with the Export permission.
- [ ] **Refused or with a debt** (card of Erika Mazalová, without confirming): the upcoming booking stops it; with only a debt the dialog offers "Ponechat dluh bez jména".
- [ ] **With credit** (card of Roman Šťastný, without confirming): "Kredit 500 Kč" and "Ponechat zůstatek bez jména", and "Anonymizovat" stays off until it is ticked. With payout on, "Vyplatit" opens the payout; once paid out the whole block is gone. Ticking and anonymising moves no money: the figure stays on the anonymised profile. A pass of value asks the same with "Ponechat hodnotu permanentek bez jména", and a payment still running refuses it outright.
- [ ] **The read-only card:** afterwards the card reads "Anonymizovaný profil" with the badge "Anonymizováno" and the date, with no edit, note or group actions. The person is gone from the list and from search, and a past booking on the calendar shows "Anonymizovaný profil".

### Reception calendar (`/calendar`, as `test-reception` with the app code)

- [ ] **A dialog across the breakpoint:** open "Zrušit rezervaci" from the panel on a wide window, narrow it below 1100 px and widen it again: the dialog stays open. What was typed into it starts over.
The demo data fills the day of the last `npm run seed`. A seed run after 12:00 shows the morning's check marks and the no-show; a run before 12:00 shows them as ordinary paid and unpaid bookings.

- [ ] **The day:** "Kalendář" is first in the menu, and `/admin` leads here too. Squash today, Kurt 1–6:
  - 15:00–22:00 is full: 36 bookings, 4 of them amber with "Kč";
  - the morning has 6 with a check mark and 1 red with ✕;
  - what is over is faded, and a black line marks now;
  - the legend above the grid names every colour;
  - on a wide window (2560 px) the grid fills all the width beside the sidebar, also in the week, and on a tall one its rows grow to fill the height; "Zákazníci" and the other staff pages stay centred at their usual width.
- [ ] **Moving around:** ‹ and › change the day with no visible wait. The date opens a calendar, past days included. "Dnes" comes back. The sport dropdown changes the grid and is remembered on this device.
- [ ] **The card on hover:** rest on Eva Svobodová (Kurt 2, 18:00) for a moment. The card shows the phone, the group badges, "Dluh 150 Kč", paid and left to pay, and the notes, complete at once when the page has been idle for a few seconds. Moving quickly across blocks opens nothing; with a card open, moving to another block takes the card there at once.
- [ ] **A new booking:** an empty cell shows "+" on hover and opens the new booking dialog with that court and time. "Nová rezervace" opens it with the court and time to choose; on a past day it opens on today. Time already gone has no "+".
- [ ] **Finding the customer in the dialog:** type `novak` in "Zákazník". The results float over the dialog, past its edge, and the dialog keeps its height. In a short window they shrink and scroll inside, or open above the field. The first Esc closes the results, the second the dialog. On a phone they stay in the sheet.
- [ ] **Several courts at the desk:** in the dialog, "Kurty" is a dropdown with checkboxes; taken and closed courts are disabled with the reason. Pick two: the card names both, each court has a price line, the button reads "Vytvořit 2 rezervace", and the toast names both courts. A length that does not fit one of them is disabled.
- [ ] **Live:** keep the calendar open. In another browser, as `test-customer`, start booking a free Squash time today. Within 5 seconds a dashed block "Rezervuje online" rises into place; nothing else moves. Hover it to see "Drženo do". When the checkout is cancelled, the block goes away.
- [ ] **Closures:** next Wednesday, Kurt 4 has the striped "Oprava podlahy" with two bookings beside it, ringed with a warning mark. Their card names the closure.
- [ ] **The week:** "Týden" + Tenis + Kurt 1 shows this week's 12 bookings, today's column tinted; closed mornings say "Zavřeno" in their stripes. ‹ › move by a week. The date picker marks the chosen week as one band; hovering any day lights up its whole week, and a click picks that week.
- [ ] **Keyboard:** Tab into the grid, then use the arrows. Enter on a free cell opens the dialog. Enter on a block opens its panel; Esc closes it.
- [ ] **Tablet** (768 px with touch, or a real tablet): rows are taller (44 px), and many courts scroll sideways with the times staying in place. The booking panel slides in from the right over the grid. Hold a block for a moment to drag it.
- [ ] **The panel:** click Karel Svoboda on Squash, Kurt 5, 9:00 on the seeded Monday (the second Monday from the seed run; 9 November after a seed on 31 October). It shows "Zaplaceno", the phone, what was paid and the history. The customer row opens their card. "Zrušit rezervaci" is locked: the app cannot return money yet.
- [ ] **Moving:** "Přesunout" tints where the booking fits. Click Kurt 5 18:00. The dialog shows "+100 Kč k doplacení" and the new price counting up. Confirm. The panel shows "Zbývá zaplatit 100 Kč" and "Přesunuto z Kurt 5 · 9:00 na Kurt 5 · 18:00". Esc or "Zrušit přesun" leaves move mode; the day can change meanwhile.
- [ ] **Dragging:** drag a block to another court. The ghost snaps to the grid and turns red with "Obsazeno" over a taken time, and dropping there springs it back.
- [ ] **Time just taken:** pick a target, then book that time in another browser before confirming. A toast says it is taken, the day refreshes and you can pick another.
- [ ] **No-show:** on a booking that has started, "Označit nedostavení" shows the fee, "se zapíše jako dluh" and "1. přestupek z 2". Before the start it is locked with "Až po začátku hry".
- [ ] **Cancel:** on next Wednesday's Kurt 4 booking under "Oprava podlahy" the panel asks to move or cancel free, and the cancel is free with no strike. On a booking less than a day ahead it shows the fee and the strike.
- [ ] **Waiving** (as `test-centre-admin`): the cancel dialog has "Prominout poplatek". Turned on, the fee is struck through and the strike goes; the history shows "Poplatek … prominut". `test-reception` has no such switch.
- [ ] **From a customer's card:** open Eva Svobodová, "Nová rezervace". The calendar says "Vyberte volný termín · Eva Svobodová", also after changing the day. A free cell opens the dialog with Eva picked. Cancelling the dialog keeps her picked, so another slot can be chosen; "Zrušit" in the line or a created booking ends it.

### Booking (signed out, then as the customer accounts)

- [ ] Home: the sport cards show courts and today's free times ("dnes zavřeno" when closed).
- [ ] "Rezervace" opens a sport in the calendar. Tomorrow's squash has one free 30-minute slot on Kurt 6. Hover it to see the price: guests pay more than `test-customer` (Členové).
- [ ] "Časy" shows several days side by side from the chosen date: two on a tablet, three at 1280 and 1440 px, five on a wide screen, and one on a phone (with one court, as Nohejbal, there is no map and four fit at 1440 px). Each time is one button with the number of free courts ("6 volných kurtů"); tapping it opens those courts under it and tapping it again closes them, with a chevron that turns. Only one row stays open, apart from rows holding a chosen court, which close only from their own button; the choice stays in the summary. With a mouse the courts are an even grid of three columns, with no stretched buttons at any width. A time with one free court, and every time of Nohejbal, shows the court directly. A full time reads "Plno". A closed or sold-out day is one muted line, "Zavřeno" or "Plno", beside days you can still use. On a phone the buttons and courts are large (52 px), about three courts across. With a keyboard, focus moves to the first court and Escape closes the row. Your choice of view is remembered.
- [ ] Switching days doesn't flash skeletons: on a normal connection the rows just change. On a slow one the last rows stay faintly dimmed, then a skeleton shows after about 150 ms.
- [ ] The day after tomorrow is sold out. In the calendar, or in "Časy" on a phone, you get alternatives (other sports, nearest times) and "Hlídat uvolnění".
- [ ] **Several courts:** in "Časy" open the 18:00 row, tap Kurt 2 and Kurt 3, then "Pokračovat". Each court can also have its own time. Another time on the same court moves its selection, and a tap on the chosen chip removes it. At the limit the day's other courts are disabled and the summary says why. A tap on another day starts a new selection there, because one order is one day. In the calendar, tap a second court the same way.
- [ ] **Mapa kurtů in "Časy":** every sport with several courts has the map. From 1000 px it is a window at the bottom right, like a chat window, open by default, floating over the days (four at 1440 px, five from 1712 px). Its minus (or Esc, while focus is inside it) turns it into a big button, "Mapa kurtů" or "Mapa kurtů · 2"; a click on the button opens it again. A reload remembers which on this device, and the page can scroll the last rows clear of the window. The selection summary stays clear of it at every width, moving left of the centre near 1280 px. Below 1000 px the map sits above the rows and, once the rows reach the top, one strip of court names slides in over them (the rows don't move, and it scrolls sideways). Point at a tile with nothing picked: the rows where that court isn't free fade quieter and the others stay as they are, with no border on any time; moving straight to the next tile doesn't flash, and a time under the pointer softly tints its courts' tiles. Tap any number of courts: each gets a ring and a check, and every row then shows just those courts as chips. A time where they are all taken reads "Vybrané kurty jsou obsazené", a fully taken time "Plno". A court you chose stays in its row even if it isn't picked. "Zrušit výběr" (the X in the strip) clears them. Picks stay in the link through a reload, another day, another length and the switch to Kalendář; another sport starts without them. Nohejbal (one court) has no map; Badminton shows names only.
- [ ] **Kalendář has no map:** no button and no window at any width, as the courts are already its rows. Switching from Časy with the map open closes it; back in Časy the map and its picks are as you left them. From 1280 px with a mouse, the sentence under the calendar names dragging and the right click: dragging along a court selects the stretch, a right click on a selection removes it.
  - `test-customer-trusted` is capped at 2 courts, once their seeded debt is settled. `test-customer` (Členové) can take up to 4.
- [ ] **Checkout:**
  - a countdown for how long the courts are held; reloading the page keeps the courts and the countdown; the back button in the app gives the courts back at once, closing the tab or going to another site within half a minute;
  - extras per court (try "Zapůjčení rakety");
  - only "Na recepci" as payment;
  - "Potvrdit rezervaci" gives one QR code per court and a calendar file. "Rezervováno" arrives once as the top-up does: the circle fills, the check draws, one ring leaves, and the page follows under it, with the code readable and the buttons working at once. Reload or come back: the finished mark, no second play. The same on "Zaplaceno" after paying a booking online. With reduced motion on: the finished mark at once.
- [ ] **Benefit cards at checkout** (first, as `test-centre-admin` with the app code, turn MultiSport on in "Benefitní karty" and set Squash to 30 min):
  - as `test-customer`, Squash 60 min shows MultiSport beside "Na recepci"; picking it starts at 1 card with half the price to pay, and − is disabled;
  - + to 2 cards shows "Doplatit 0 Kč", and + is disabled;
  - two courts start at 1 card too, split as "Kurt 1 · 1 karta" and "Kurt 2 · 0 karet";
  - as `test-customer-watch`, it starts at 2 cards and can be confirmed; − to 1 card says why the rest can't be paid at reception and disables the button; with a racket added at 2 cards it asks you to remove the add-on;
  - the confirmation and "Moje rezervace" show the cards to bring and only what is left to pay.
- [ ] Signed out, picking a time asks you to sign in, then brings you back to your selection.
- [ ] `test-customer-debt` sees the debt notice, and `test-customer-limited` the late-cancel limit. `test-customer-watch` has to pay in advance, so they are sent to reception.
- [ ] **Moje rezervace:**
  - upcoming and past bookings, each with its badge;
  - the booking detail with its QR code;
  - cancelling shows the fee tier and the fee;
  - a paid booking says it can only be cancelled at reception.
  - A two-court order is one card with both courts, its total and one payment state; with different times each court is a row.
  - Open it: every court has its own code and "Zrušit rezervaci". Cancelling one court keeps the other, the card reads "Zrušeno 1 ze 2" beside its payment state and stays under "Nadcházející", and that court's row reads "Zrušeno". Cancel the other too and you land on "Moje rezervace" with "Rezervace je zrušená.", and the card reads plainly "Zrušeno" under "Proběhlé". A single booking cancelled from its own page ends the same way; a cancel that fails stays on the page.
  - Open that cancelled order: one card, "Zrušeno" once at the end of the title, the courts and the time once, no code and no actions. "Storno poplatek" is one total; if the courts differ, one line per status ("Zaplaceno", "Prominuto", "Dluh"), and no row with no fee. On a wide window the status ends where the card ends, also on a partly cancelled order's courts.
  - A past booking that owes past due, an imported debt included, reads "Dluh" with the amount on its card, under "Platba" on its detail and on its court on the order page, and the rows of "Kredit" sum to what it says is owed (a debt on no booking has no row). A no-show shows "Platba" only when what is owed is more than its fee.

### Check-in (`http://jih.localhost:4173/check-in`, as `test-reception` with the app code)

The seed times its bookings from "now", so run it during opening hours (8:00–20:00). Check-in opens 60 minutes before a booking starts.

- [ ] "Check-in" sits in the staff menu after "Zákazníci". The screen has its own top bar with the calendar and your account.
- [ ] The camera asks for permission. On a phone or tablet it needs https; without it the screen says so and the search still works.
- [ ] **A scan:** show a booking's QR code from "Moje rezervace" (as `test-customer`) to the camera. The result appears at once with "Kód načten". Holding the code there changes nothing. A different code replaces a result you didn't act on.
- [ ] **A USB scanner at the desk:** with one set to the keyboard layout of the computer, or by pasting a booking's code anywhere on the page, the result appears at once with "Kód načten", wherever the cursor is, and the search stays empty. The same code again within 3 s does nothing. Typing a name still searches.
- [ ] **A USB scanner on the wrong layout:** with a scanner set to US on a computer with the Czech keyboard, a scan still opens the result with "Kód načten" and the search stays empty, though the code's digits come out as `ěščřž…`. This is checked only with simulated key presses so far, so try it on a real scanner.
- [ ] **Without a code:** search by name or phone in "Bez kódu: jméno nebo telefon…". The list narrows to that customer's bookings today, with a chip to clear. Or pick anyone from the list of arrivals in the next hour.
- [ ] **The seeded cases:**
  - Jana Nováková: "Není co řešit" with "Studenti: platné do …".
  - Vojtěch Beneš: "Studenti: platnost skončila …". "Ověřit: Studenti" turns the row valid and says "Cena této rezervace se nemění". Or "Status už neplatí" asks first, then the row is gone.
  - Filip Novotný: "Nezaplaceno …". "Odbavit" checks in anyway.
  - Lenka Marková: "Odbavit i Kurt 4" is ticked, and one tap checks in both courts.
  - Eva Svobodová: "Dluh 150 Kč · starší poplatky" on its own row.
- [ ] **After "Odbavit":** the button says "Odbaveno", then "Odbaveno 18:02 · …" and "Vrátit check-in". The list shows a tick. Undoing asks first and says "Check-in vrácen".
- [ ] **On the phone:** the result opens as a sheet over the page. It closes after "Odbavit", by dragging it down, or by tapping beside it. With a card remainder ("… k doplacení …") it stays after "Odbavit" until you dismiss it or scan the next code.
- [ ] **From the calendar:** the hover card and the side panel have "Check-in", which opens the same result in a dialog. A checked-in booking offers "Vrátit check-in" and says the no-show has to wait for it. The history shows who checked in and how.
- [ ] **From the customer card:** "Check-in 18:00" for one booking today. With several, "Check-in" lists today's bookings to pick from.
- [ ] **Moje rezervace** (as a customer whose booking was checked in): "Odbaveno" sits before the payment badge while the booking runs, and stands alone once it has ended. A booking that closed by itself says "Proběhlo".

### Check-in rules (`/admin/booking-rules`, as `test-centre-admin` with the app code)

- [ ] The "Check-in" card sits after "Platba později". Each choice and the toggle save on their own: a loader, then a check beside them. There is no save button.
- [ ] "Vypnuto" dims the "Samoobslužný check-in" toggle, turns it off and says why; the tablets stay listed. "Check-in" leaves the staff menu. Reload: the choice is still there. Choose another mode and turn the toggle back on yourself.
- [ ] "Spárované tablety" lists each tablet with its date, who paired it and when it was last used. "Odpojit" asks first.

### Firma a platby (`/admin/company`, as `test-centre-admin` with the app code)

The gateway here is the local simulator of Comgate, with its own page instead of a real payment; no real money and no live account exist.

- [ ] Every field saves on its own when you leave it: a loader after a moment, then a check at the end of the label's line. There is no "Uložit změny".
- [ ] IČO takes 8 digits and DIČ a country code with 8 to 12 digits: anything else shows an X, and its tooltip says why. Nothing is saved until it is right.
- [ ] Empty "IČO" brings the banner "Doplňte IČO…"; fill it in and the banner goes.
- [ ] "Číselné řady" has three series. Change a pattern or raise a next number and "Další:" follows. A lower number shows an X with the reason, and a pattern without `{N…}` is refused too.
- [ ] "Plátce DPH" off hides the rates; the rates themselves can't be edited.
- [ ] "Platební brána Comgate" on `jih` reads "Testovací režim" with a masked merchant id, and "Přepnout na ostrý provoz" is off with "Ostrý provoz zatím není povolen".
- [ ] Only on a copy with `PAYMENTS_LIVE_ALLOWED=true`: "Přepnout na ostrý provoz" opens a dialog with one sentence of counts: bookings to pay again, debts owed again, credit removed, passes, vouchers and memberships voided. "Zrušit" changes nothing. Confirming switches, and each figure then shows: a pass or voucher bought online in test mode can no longer be used, and a court drawn from it reads as unpaid on the calendar. Holdings sold at the desk stay. A pass bought wholly from credit in test mode goes too, its money back on the credit and then only the test part of it taken, so real credit stays. Going live is one-way: the row then reads "Brána je v ostrém provozu. Zpět na test už přepnout nejde." with no button, and "Změnit klíče" or "Odpojit" and connecting again stay live. If the figures fail to load, the dialog says so with "Načíst znovu" and "Přepnout" stays off.
- [ ] "Změnit klíče": a wrong secret keeps the old keys and says Comgate refused them. `fake-merchant-2` with `fake-secret-2-not-real` is accepted; after a reload only the mask shows.
- [ ] "Odpojit" asks once. The portal block with the address and IP stays, with copy buttons, and "Nabízené platební metody" waits for the next connection. `sever` starts this way.
- [ ] "Nabízené platební metody" has no switches: it reads Comgate's answer, and "Ověřit znovu" asks again.
- [ ] In "Sporty a kurty", "Platba online" saves on its own beside the sport's other settings; with no gateway its caption says it is offered after connecting. An add-on's "Sazba DPH" is "Podle ceníku" unless you pick a rate, and saves with the dialog.

### Benefit cards at the centre (`/admin/benefit-cards`, as `test-centre-admin` with the app code)

- [ ] "Benefitní karty" sits in the staff menu after "Pravidla rezervací". MultiSport covers Squash 30 min and Padel 15 min; Firemní benefit covers Badminton 30 min. An empty cell reads "nepokryto".
- [ ] Name, mark, "Přijímáme" and each minutes cell save on their own: a loader, then a check; a refused value gets an X with its reason. There is no save button.
- [ ] "Přidat poskytovatele" asks for a name and a mark. A taken name says so at its field. A new provider starts turned off.
- [ ] **The report:** last month opens first, with MultiSport's visits, cards and "K doplacení", and a row per sport under each provider. "Neuzavřených návštěv" counts the cards never resolved. A month with nothing says "V tomto měsíci žádné návštěvy". "Stáhnout CSV" is off without a visit.
- [ ] **Check-in rules:** while a provider is on or a booking waits for its cards, "Vypnuto" in Pravidla rezervací is disabled with "Benefitní karty potřebují check-in".

### Benefit cards at the desk (`http://jih.localhost:4173/check-in`, as `test-reception` with the app code)

Run the seed during opening hours (8:00–20:00). Radek Beneš has the seeded cases, on Padel at 15 minutes per card.

- [ ] **In the list:** Radek's bookings read "Kurt 1 · 2× MultiSport" instead of a payment word.
- [ ] **The stepper:** open his booking that has started. "Ověřte 2× MultiSport" and "Použito karet: 2 z 2", with "K doplacení" beside it.
  - − to 1: "Použito karet: 1 z 2", and "K doplacení" rises with no wait.
  - + past 2: "Použito karet: 3" and "V rezervaci jsou 2 karty". + stops when the cards cover the whole time.
  - − to 0: "Bez karty se platí celá cena", the whole price is left, and − stops.
- [ ] **"Odbavit" with fewer cards:** "Použito 1 z 2 karet · k doplacení …" on the warning tint, with no "Zkontrolujte" above it. With everything covered the row is calm and says 0 Kč.
- [ ] **"Vrátit check-in":** asks first, says "Check-in vrácen", and the stepper is back at 2 z 2.
- [ ] **Two courts:** his next booking is two courts with 4 cards each. "Ověřte 8× MultiSport" has a stepper per court, each with its own "K doplacení". Untick "Odbavit i Kurt 2": its stepper leaves and the title reads 4×. Tick it again; one tap checks in both with the cards shown.
- [ ] **"Přidat kartu":** on Filip Novotný's Badminton booking, unpaid and with no cards.
  - The button sits under "Nezaplaceno …". One provider covers Badminton: "Ověřte Firemní benefit", "Použito karet: 1", and the unpaid row is gone.
  - − back to 0 takes the card away and brings the row back.
  - As `test-centre-admin`, give MultiSport Badminton too. Now the card comes first: "Karta" with "Vyberte kartu" and the minutes per card; the stepper appears after the pick.
  - A paid booking has no "Přidat kartu".
- [ ] **A court with no card** in a two-court order keeps "Nezaplaceno … · Kurt 2" with "Přidat kartu · Kurt 2".
- [ ] **"Karty k dořešení (…)":** one row under the arrivals, gone at 0. The count starts at 1 and rises as today's seeded bookings end. It opens the list (a sheet on the phone) of past bookings, oldest first, with Radek's booking from two days ago. An item opens with "Odbavit" and "Označit nedostavení" with its fee. Nothing happens by itself. After the no-show the row is gone.
- [ ] **The tablet:** scanning a booking with unconfirmed cards says "Zastavte se prosím na recepci". Only the desk confirms cards.

### Benefit cards in the calendar (`/calendar`, as `test-reception` with the app code)

- [ ] **The block:** a booking whose cards wait has a dashed caution frame and the provider's mark, `MS`. Selected, it keeps that frame with the accent ring outside it. A past one stays unfaded: open two days ago in Squash. The legend has "Karty k ověření". After check-in with something left it turns "Nezaplaceno" like any other.
- [ ] **The hover card:** "MultiSport" with "2 karty k ověření", "Zaplaceno 0 Kč" and "Zbývá zaplatit" at the declared cards. After check-in "použito 1 z 2 · 150 Kč", and "Zaplaceno" still holds only money.
- [ ] **The panel:** the badge "Karty k ověření"; the court at full price, then "MultiSport · 1 karta k ověření −150 Kč", then "Zbývá zaplatit". After check-in "MultiSport · použito 1 z 2 karet". After a no-show (yesterday's Squash) only "MultiSport · 2 karty neověřeny", with the fee on the full price.
- [ ] **The history:** "Potvrzeno · 2× MultiSport", "Použito 1 z 2 karet MultiSport" above "Check-in · …", "Check-in vrácen · karty se ověří znovu", "Karta přidána na recepci · použito 1 MultiSport", "Nedostavení · 2× MultiSport neověřeno", and after a move that lowered the cards "Přesunuto na 60 min · karet 2 místo 3".

### Self check-in on a tablet (`http://jih.localhost:4173/self-check-in`, no sign-in once paired)

A real tablet needs https for its camera, and the live copy runs on http. On this computer `jih.localhost` counts as secure, so use a webcam and a QR code on your phone.

- [ ] **Pairing:** as `test-reception` with the app code, on `/check-in`, the avatar menu has "Samoobslužný režim na tomto zařízení" while self check-in is on. The dialog says what happens. "Přepnout tablet" signs you out and lands on the tablet screen, in the centre's logo and colours. Opening `/calendar` now asks for sign-in.
- [ ] **A scan:** a QR code from "Moje rezervace" of a booking with nothing to settle says "Vítejte!", the first name, the sport, the court and the time. Below it a bar empties and "Skenovat další za 6 s" counts down, then the scanner is back.
- [ ] **Scanning again:** "Check-in už proběhl", with the same details.
- [ ] **Something to settle** (unpaid, a debt, an expired student): "Zastavte se prosím na recepci", and nothing says why.
- [ ] **Other answers:** more than an hour before the start, "Check-in začne v 17:00". After the end, "Rezervace už skončila". Any other QR code, "Tento kód tu neznáme".
- [ ] **No network:** turn the api or the Wi-Fi off and scan. "Spojení se nezdařilo", the scanner returns, and the tablet stays paired.
- [ ] **Turned off:** switch the toggle off in the rules and scan. "Samoobslužný check-in je teď vypnutý". Switch it on: the next scan works without pairing again.
- [ ] **Camera refused:** block the camera in the browser and reload. "Kamera nefunguje · Zavolejte prosím recepci".
- [ ] **Disconnected:** "Odpojit" in the rules, then scan. "Tento tablet není spárovaný.", with "Přihlášení personálu" leading to the staff sign-in and Check-in to pair again.

### E-mails (Mailpit, `http://127.0.0.1:8025`)

Every e-mail lands in Mailpit, and none leaves this computer. It should appear within about a minute of its cause. `cd api && npm run seed` queues the stories below again, so you can repeat them. Mailpit also keeps other test runs' e-mails: search by the address.

- [ ] **Confirmation in Czech:** `eva.svobodova@example.com`, "Rezervace potvrzena: Padel", tomorrow 18:00, from "Sportcentrum Jih". Check Jih's colours, the QR code, "Cena 300 Kč · zaplatíte na recepci" and the attached `.ics`. "Moje rezervace" opens the live copy.
- [ ] **Confirmation in English:** `john.smith@example.com`, "Booking confirmed: Padel", in Jih's look.
- [ ] **Another centre:** `test-customer@example.com`, "Booking confirmed: Tennis", from "Sportcentrum Sever", in English, with Sever's yellow and the price in EUR.
- [ ] **Closure:** "Kurt bude zavřený: Squash" to `martin.kratky@example.com` and `test-customer-trusted@example.com`.
- [ ] **No address:** the walk-in Petr Novák has a booking tomorrow at 19:00 and no e-mail, so nothing arrives for him.
- [ ] **Reminders:** Jih reminds 24 hours ahead, so after 18:00 today Eva gets "Připomínka: Padel" and John gets "Reminder: Padel". Each gets one.
- [ ] **Reminder settings:** as `test-centre-admin` with the app code, Pravidla rezervací → "Připomenout před začátkem" takes 0 to 168 hours and saves by itself; 0 turns reminders off, and 169 shows "Zadejte 0 až 168 hodin." As `test-customer`, Profile has the "Připomenutí … h před rezervací" switch, hidden when the centre has set 0.
- [ ] **Cancelled:** as `test-customer`, cancel a booking in "Moje rezervace". "Rezervace zrušena" arrives at `test-customer@example.com`.
- [ ] **Moved:** as `test-reception` with the app code, move Eva's Padel booking in the calendar. "Rezervace přesunuta" shows "Nově" and "Původně", and its QR code is unchanged.
- [ ] **Watch:** as `test-customer-trusted`, cancel the Squash evening two days from now. `test-customer-watch@example.com` gets an e-mail saying the time is free, and its link opens that day. Cancel another time on that day within 15 minutes: if it is still free when the 15 minutes end, a second e-mail arrives then; if someone has taken it, none does.

Every background job runs by itself on this copy, except the anonymisation of inactive customers: its erasures are final, so it runs only by hand. `cd api && npm run seed` brings the seeded hold back.

- [ ] **Expired hold:** an abandoned hold expires within a minute of running out, and "Rezervace vypršela" arrives soon after. The seeded one goes to `test-customer-trusted@example.com`.
- [ ] **Student status:** the reminder goes out 14 days before a status ends. The job runs daily and once when the job loop restarts. The seeded one goes to `lucie.kralova@example.com`.
- [ ] **Ended bookings:** within 5 minutes of its end, a paid booking reads "Proběhlo" in the panel and in "Moje rezervace". An unpaid one stays open for reception.

- [ ] **Audit log** (`jih` as `test-centre-admin` with the app code, Nastavení › Audit log): newest first, "1–50 z …" with a pager under the list; a row opened and Back returns to the same page. "Peníze" narrows to fees and waivers; "Personál" has a search on top and lists deactivated people; "Zákazník" stays in the field with an × once picked, and "Zrušit filtry (2)" clears both. A price change reads "Změna ceníku", "Cena: 300 Kč → 350 Kč". A row opens its customer, booking, price list or staff page; a booking opens the calendar on its own day and sport, and an invited person who has not activated reads "Pozvaná osoba". A customer export reads "CSV · 36 řádků", with "skupina …" when it was limited to one. Two people with the same short name appear in "Personál" by their full names. An "Od" more than 92 days back marks "Do", says so, and leaves the last result. "Stáhnout" saves a CSV with no customer names. As `test-reception` there is no entry and the address says you have no access.

### Platform console (`http://platform.localhost:4173`, as `test-platform-admin` with the app code)

- [ ] List of centres, suspend and reactivate a centre, create a centre.
- [ ] The suspended centre `zapad` shows its "not available" page to customers.
- [ ] **Platform admin on a centre site**: as `test-platform-admin` on `http://jih.localhost:4173`, a thin line at the top says "Jste přihlášeni jako správce platformy. Tady vidíte centrum jako zákazník.", and "Otevřít konzoli" goes to the console without another sign-in. No line for `test-customer`, or for the platform admin under an approved support grant.
- [ ] **Support access** (platform console, then `jih` as `test-centre-admin`, then `jih` as `test-platform-admin`):
  - Sportcentrum Jih's ⋯ → "Požádat o přístup k zákazníkům", a reason of 10+ characters, "Odeslat žádost" turns into "Odesláno"; "Moje žádosti" shows it "Čeká na schválení" with when it lapses. The ⋯ item is gone for jih now, and never shown on a suspended centre.
  - `http://jih.localhost:4173/admin/support-access` (Nastavení › Přístup podpory): the request under "Čeká na vás"; pick 24 / 48 / 72 h, "Schválit" opens a confirm dialog, "Schválit na 24 h". The grant moves to "Aktivní přístup" with "Platí do …".
  - Back in "Moje žádosti" the request reads "Schváleno" with "Otevřít centrum". Press it: `http://jih.localhost:4173/customers` opens without another sign-in, with the banner "Přístup podpory · jen čtení · do …", only "Zákazníci" in the sidebar, no group filter, no duplicates, no "Nový zákazník". Search `svobodova`, open Eva: no edit, ⋯, add or verify controls.
  - As the centre admin, "Zrušit přístup" turns into "Zrušeno" and the grant moves to Historie. Support's next search shows "Přístup podpory skončil".

### Taking a payment at the desk (`/calendar`, as `test-reception` with the app code)

- [ ] **"Zaplatit teď" on a court next month, left unrecorded:** no debt yet. The customer can still book online, Kredit shows no debt, and the panel reads "Platba na recepci" with no "navíc dluh". Once the court has been played it is a debt. "navíc dluh" only ever names what is owed besides the booking on screen.
- [ ] **From the panel:** open an unpaid booking. "Přijmout platbu" lists what is due, all ticked: this booking plus any debt of the customer. Type "Přijato hotově": "Vrátit" appears, and letters do not go in. "Přijmout {částka}" records it. The dialog then shows what was taken and the receipt's number, as a link at once: a click downloads the PDF, even with nothing having rendered it yet. Close the dialog: the document is still in the booking's panel, under "Platby", and on the customer's card, under "Platby", whatever day it was paid. The block turns neutral within 5 seconds.
- [ ] **A split:** tick both "Hotově" and "Terminál". Type one amount and the other takes the rest. The terminal is not connected: charge it there, record it here.
- [ ] **A part only:** lower "Částka". "Zůstane k úhradě" shows what stays, and the booking stays unpaid until it is all in.
- [ ] **A debt:** on the card of Alena Dušková (`/customers`), "Přijmout platbu" lists her fees and takes them. The check-in screen's "Nezaplaceno" and "Dluh" rows have "Přijmout" too.
- [ ] **A new booking:** "Na recepci" in the new booking dialog opens the payment right after the booking.
- [ ] **Someone was faster:** take the same payment in two browsers. The second says nothing was recorded, and "Není co přijmout."

### Finding a document later (`/calendar`, `/customers`, as `test-reception`)

- [ ] **The booking's panel:** a paid booking has "Platby": each payment on it with the date, how it was paid, its share on this booking and the document. It reads the same on a booking paid weeks ago. A payment that also paid something else still shows only this booking's share; its document holds the whole sum.
- [ ] **The customer's card:** "Platby" lists the customer's payments, newest first, "Načíst další" after ten, each with its documents and "Vystavit fakturu" while it has none. A merged duplicate's payments are on the survivor. An anonymised customer's card keeps them, with no "Vystavit fakturu". Refunds stay in "Platby dne", behind their permission.
- [ ] **A document past its retention** reads its number and "PDF už není k dispozici", with no link.

### Returning money (`/calendar`)

- [ ] **Without the permission** (`test-reception`): on a paid booking, "Zrušit rezervaci" names the permission it needs, and its dialog explains it with no confirm button. The same in "Označit nedostavení" and a move to a cheaper time.
- [ ] **With it** (`test-reception-refund` or `test-centre-admin`): the dialog shows "Vrátit", how it splits ("… hotově", "… na kartu přes Comgate") or "na kredit zákazníka", "Kam vrátit" and "Důvod". Confirming without a reason asks for one; "Jiný důvod" asks for a note. A cancel under a closure has "Uzavírka" already chosen.
### Platby dne (`/reception/payments`, as `test-reception` with the app code)

- [ ] **A refund of a fee** reads "Vrácení · Poplatek", as its payment row reads "Poplatek", not "Vrácení · Rezervace Kurt 1".
- [ ] **The day:** the rows of today with "Podle způsobu platby", "Podle personálu" and "Hotovost" beside them, plain lists with no tiles. ‹ › moves a day, and the day between them opens the calendar, with past months and on a phone with "Použít"; a day with nothing says "Tento den žádné platby." and "Export CSV" is off.
- [ ] **A refund and a test row:** a refund reads negative, "Vrácení · …". A payment made on the local stand-in for Comgate is marked "Test" and stays out of every sum ("1 testovací se nepočítá").
- [ ] **The filter:** "Všichni" is a dropdown of the staff; a pick narrows the rows and the lists.
- [ ] **Export CSV** downloads the day as the filter shows it, with no customer names.
- [ ] **A row** opens its panel: when, how, who, the documents, "Vystavit fakturu" and, with the Refund permission (`test-reception-refund`, `test-centre-admin`), "Vrátit". A document is a link from the first moment.
- [ ] **"Nezaplaceno":** what is still due, oldest first, an anonymised person as "Anonymizovaný profil". "Přijmout" opens the payment for that order. As `test-centre-admin` also "Odepsat", with a reason and no note; the item leaves the list.
- [ ] **Odepsaný poplatek:** po "Odepsat" u poplatku za nedostavení nebo storna vidí `test-customer` na rezervaci "Prominuto · částka", žádný "Dluh" ani "Poplatek zaplatíte na recepci". Na kartě zmizí "Dluh".

### Vrácení (`/reception/refunds`, as `test-reception-refund` with the app code)

- [ ] `test-reception` has no "Vrácení" in the menu, and the address says there is no access.
- [ ] **"Ke kontrole" first:** "Zkontrolujte v Comgate" with "Proběhlo" and "Neproběhlo", "Nepovedlo se" with "Vrátit znovu". Nothing asks Comgate here: the person looks in its portal and writes down what they found. "Proběhlo" moves it to "Ostatní" as "Zadáno".
- [ ] **"Ostatní":** "Zadává se" until the job sends it, "Zadáno" for a gateway refund, "Vráceno" for cash, terminal and credit. "Neproběhlo" stays on "Zadáno", for a rejection Comgate reports later by e-mail.
- [ ] **A failed refund that has been sent again:** once nothing is left to refund of that payment, "Nepovedlo se" moves from "Ke kontrole" to "Ostatní", with no "Vrátit znovu". While money is still left it stays in "Ke kontrole", and if the new refund fails too, both are back there.
- [ ] **"Vrátit platbu"** (from "Vrátit znovu", or "Vrátit" in the day's panel): digits only with the unit inside, "vrátit lze nejvýše …" from the server, more than that is refused on the spot. "Kam vrátit", how it goes back, "Důvod", a note with "Jiný důvod". On a booking that still runs it says the amount will show as due again.

### Platba online (as `test-customer`, on jih)

- [ ] **Back to a paid order's checkout** (browser back from the confirmation, or its `/book/checkout/<order>` address): "Rezervováno" with "Zaplaceno" and "Moje rezervace", never "Čas na dokončení vypršel". A released hold still reads "Čas na dokončení vypršel".
The live copy pays through a local stand-in for Comgate, with a plain page that has "Zaplatit" and "Zrušit". No real money moves.

- [ ] Pick a Squash time and go on to "Shrnutí a platba". "Platba" lists the device's wallet (Google Pay in Chrome or on Android, Apple Pay on an iPhone), "Karta nebo převod" and "Na recepci při příchodu". The button says "Zaplatit 370 Kč"; with the desk chosen it says "Potvrdit rezervaci".
- [ ] Add a racket, pick "MultiSport" with 1 card and "Karta nebo převod" under "Doplatek", then "Zaplatit". On the gateway's page wait past 30 seconds: the hold stays.
- [ ] With MultiSport chosen on a sport with the gateway, "Platba" shows its tile alone. Another tap on it, or "Bez karty" at the top right of "Kolik karet přinesete?", takes the cards off and the ordinary tiles come back.
- [ ] Tile widths: with the credit tile shown, the method tiles beneath it stack at full width (booking checkout, "Doplatek", `/credit/passes/buy/...`). Without it they sit in two columns, and a lone or odd last tile takes the whole row.
- [ ] "Zrušit" on that page: "Platba je zrušená" with the countdown cut to at most 10 minutes. "Zpět k platbě" opens checkout with the same add-on, card count and method.
- [ ] Tick an add-on: "Zaplatit" is off for a moment with the old sum, then on with the new one. The gateway's page asks for that sum.
- [ ] "Zaplatit" again, then the browser's back button: "Platba už probíhá" with "Pokračovat v platbě" and "Zrušit platbu". A reload shows the same.
- [ ] "Pokračovat v platbě", then "Zaplatit" on the gateway's page: "Čekáme na potvrzení platby" for a moment, then "Zaplaceno" with the code, the booking, "Zaplaceno 370 Kč" and the document ("Doklad TEST-…", a link at once). The reception calendar shows the block as paid.
- [ ] Sportcentrum Sever has no gateway: nothing there offers online payment.

### Moje platby and paying later (on jih)

- [ ] **The order:** rows read newest first by the date each one shows: when it was paid, or when it started if the money hasn't come.
- [ ] **Moje platby** (`test-customer`): Profil, the row "Moje platby". Each payment shows what it was for, the date and how it was paid ("online", "hotově", "terminál"), the amount and its status. Documents are links to their PDFs from the first moment; only a document past its retention shows its number with no link.
- [ ] **Invoice:** "Vystavit fakturu" on a paid payment. A wrong IČO or DIČ says what is wrong. Once issued, the invoice is on the row and the button is gone: a payment has one invoice. A payment refunded whole, or late money going back, has no button at all. An invoice carries today as its issue date and "Datum platby" on a line of its own.
- [ ] **An unpaid booking:** `test-customer`, "Moje rezervace": the Tenis in six days has "Zaplatit online" on its card and "Zaplatit online 550 Kč" in its detail. A booking whose order has nothing to charge has neither. "Zaplatit" on the gateway's page and the booking reads paid.
- [ ] **A debt:** `test-customer-trusted` (400 Kč) or `test-customer-debt` (150 Kč): the picker shows "Dlužíte … Online rezervovat můžete po zaplacení." with "Zaplatit online". Once paid the notice is gone and booking works. The button again during a running payment opens that payment's page, "Čekáme na potvrzení platby" with "Pokračovat v platbě", which goes back to the gateway's page.
- [ ] Sportcentrum Sever has no gateway: no "Zaplatit online" on a debt or a booking there.

### Kredit: the wallet (phone, tab "Kredit"; desktop, top bar)

- [ ] **The page:** `test-customer`, "Kredit": "Zůstatek v centru Sportcentrum Jih" with 1 240 Kč in a card on a gradient of the centre's accent, "Dobít" with 500, 1 000, 2 000 (chosen) and 5 000 Kč, "Jiná částka" with "Od 100 Kč do 20 000 Kč", and one caption: when the credit expires, and that it can be used only for the centre's services. "Pohyby" lists Dobití · Google Pay, Badminton, Vrácení storna, Squash and Padel.
- [ ] **The dock:** the amount, "nový zůstatek …" moving as you change it, and the button: "Dobít přes Google Pay" in Chrome or on Android, "Dobít přes Apple Pay" on an iPhone, otherwise "Dobít 2 000 Kč". On a phone it is one row, about 64 px, above the tab bar: the amount with "nový zůstatek …" in small text on the left and the button on the right, which there reads only "Google Pay", "Apple Pay" or "Dobít". "Zaplatíte na zabezpečené stránce platební brány." stands under the amounts on the page. Past the amounts, scrolling down the rows it steps away and scrolling up brings it back; nothing on the page moves when it does, and at the very end of the page it is there again, clear of the last row.
- [ ] **A custom amount:** the field takes digits only. 50, and on leaving the field the range turns red. On the desktop the button is off; on a phone the row is one "Dobít" that goes to the field and focuses it. 750 and the button wakes.
- [ ] **A top-up:** 750, the button, "Zaplatit" on the gateway's page. The circle fills, the check draws itself in it, one soft ring leaves as it lands, and the balance card counts up from the old balance to the new one with "+750 Kč" under it. Under the card "Zaplaceno 750 Kč · Google Pay", then "Zpět na kredit", which works from the first frame. All of it in one centred column on a phone and on a very wide screen, with no document here: it is in "Moje platby" and in the mail "Doklad o platbě". Reload the page or come back to it: the finished state, no second play. With reduced motion on: the finished state at once. A payment still waiting shows none of this until the answer comes, and then it plays. The new row reads "+750 Kč". "Zrušit" on the gateway's page instead: "Platba je zrušená", "Kredit jsme nedobili. Můžete to zkusit znovu." and the same balance.
- [ ] **A payment already running:** start a top-up, go back without paying, and press the button again: "Platba už probíhá" with "Pokračovat v platbě" and "Zrušit platbu" in place of the amounts. After the cancel the amounts return.
- [ ] **Sportcentrum Sever:** the amounts are there to read, not to press, with "Dobít kredit můžete na recepci." and no dock. Balance 0, "Zatím tu nejsou žádné pohyby."
- [ ] **A debt:** `test-customer-debt`: "Dlužíte 150 Kč…" first, no "Dobít", the unpaid fee on top of "Pohyby". "Zaplatit z kreditu 100 Kč" is the filled button, "Zaplatit online 150 Kč" under it, and "Po platbě z kreditu zbývá doplatit 50 Kč." After the tap the balance counts down to 0, "Dlužíte 50 Kč" stays, and the row "Poplatek · Squash −100 Kč" appears. The button then reads "Zaplatit 50 Kč". A reseed puts it back.

### Kredit at the desk (`/customers`, as `test-reception` with the app code)

- [ ] **The row:** on Filip Novotný's card, "Kredit · Poslední dobití … · 1 000 Kč hotově · 1 000 Kč". It opens a panel on the right (a sheet on a phone) with "Pohyby" and "Načíst další" once there are more.
- [ ] **Dobít kredit** on the card: the amounts as chips, the third already chosen, "Jiná částka" with "Od 100 Kč do 20 000 Kč" (50, then leave the field: it turns red and the button is off), "Nový zůstatek", Hotově or Terminál. Saved: the new balance from the server, and the receipt, a link at once. On Sportcentrum Sever: 10, 20, 50 EUR and no field of your own. With no amounts set, the card has no such button.
- [ ] **Přijmout platbu, part from credit:** Ivana Bartošová owes 400 Kč and has 100 Kč. The tile reads "Kredit · 100 Kč" and is as tall as the other three. Tap it: "Z kreditu" 100, "Hotově" 300; type 500 in "Přijato hotově" and "Vrátit" says 200 Kč. Two receipts, and her credit reads 0 Kč. Typing more than there is says so and turns the button off.
- [ ] **Credit money comes back to credit:** cancelling `test-customer`'s Padel in nine days (400 Kč) reads "400 Kč na kredit zákazníka" by default; with "Na původní platbu" it reads "100 Kč na kartu přes Comgate" and "300 Kč na kredit zákazníka", because credit money only goes back to credit.
- [ ] **Vyplatit kredit:** payout is off in the demo data, so turn it on first through `PATCH /credit-settings`. Then on Roman Šťastný's panel, as `test-reception-refund` or `test-centre-admin`: no amount to type, Hotově or Terminál, the row "Výplata kreditu · hotově" with its credit note. As `test-reception` there is no such button, and with the setting off nobody has one. A balance with hellers shows the rounded sum in cash and the exact one on the terminal, read from the balance's own answer. A balance with test money behind it is refused: "Zůstatek zahrnuje testovací peníze…". A balance under half a crown opens on Terminál; Hotově says "V hotovosti to vychází na 0 Kč…" and has no button.
- [ ] **Obnovit propadlý kredit:** Marcela Holubová, as `test-centre-admin` only: one confirmation names the sum and the day, then 500 Kč and the row "Obnovení propadlého kreditu". The button goes away.
### Kredit: settings and staff lists (on jih, with the app code)

- [ ] **Produkty** (`/admin/products/credit`, `test-centre-admin`, "Produkty" in the menu, tab "Kredit"): 500, 1 000, 2 000 and 5 000 Kč, "Zákazník může zadat jinou částku" on with 100 and 20 000 Kč, 12 měs., "Nepropadá" and the payout switch off. There is no save button. Change a field and leave it: a loader if it takes a moment, then a check that fades. Only digits go in; a pasted "12,5" changes nothing.
- [ ] **Amounts:** "Přidat částku" adds an empty row, which saves only once it holds an amount; the same amount twice gets an X with the reason in its tooltip. The cross removes a row. At six amounts "Přidat částku" goes away.
- [ ] **Limits:** "Nejvyšší částka" 50: a red ring and X, "Nejvyšší částka nesmí být nižší než nejnižší.", the 50 stays, nothing is saved. Lower "Nejnižší částka" to 40 and the 50 saves by itself. Months outside 3 to 120: "Zadejte 3 až 120 měsíců."
- [ ] **Off states:** switch the custom amount off: the limits go, and in the wallet "Jiná částka" goes too. "Nepropadá" on: the months go, and the wallet stops naming a date. "Nepropadá" off again: an empty field, and credit still never lapses until you enter the months. Remove every amount with the custom amount off: "Zákazník ani recepce teď dobít nemůžou."
- [ ] **A sport** (`/admin/resources`): "Platba kreditem" under "Platba online" saves by itself, with the caption following it.
- [ ] **Customers** (`/customers`): a "Kredit" column; Jana Nováková 1 240 Kč, Eva Svobodová 630 Kč, Roman Šťastný 500 Kč. On a phone a list of name, contact and balance.
- [ ] **Calendar:** a booking of a customer with credit reads "kredit 1 240 Kč" after the phone number in the panel. With no credit it says nothing.
- [ ] **Platby dne** (`/reception/payments`, pick the day of a seeded draw, about a week back): a row with "Kredit" under "Způsob", and "Z kreditu" with "1 platba · není příjem" under "Podle způsobu platby". It isn't in "Hotovost" or "Podle personálu".
- [ ] **Vrácení** (`/reception/refunds`, `test-reception-refund`): turn the payout on in Produkty and pay credit out: the row reads "Výplata kreditu · Hotově · Vráceno", with the credit note's number as a link until then.
- [ ] **No e-mail:** Bohumil Říha (200 Kč) has no e-mail, so his credit can't be warned about or lapse. Nothing on his card or in the api names a date for it.
### Kredit: at checkout, on a booking and on a debt

- [ ] **Credit pays it all:** `test-customer`, a Squash court: under "Platba" the tile "Kredit · zůstatek 1 240 Kč", already on, "Použije 300 Kč", with no card or desk tile (MultiSport stays beside it where the sport takes it). The button reads "Zaplatit kreditem 300 Kč". Tap the tile off: the card and the desk come back and the button reads "Zaplatit 300 Kč". On again and pay: "Rezervováno", and the booking reads "Zaplaceno kreditem · 300 Kč". Cancel it for free and the money is back on the balance.
- [ ] **Credit + card:** four Squash courts for two hours (2 400 Kč): "Použije 1 240 Kč", the methods stay beneath, the summary has "Z kreditu −1 240 Kč" and "Zbývá doplatit 1 160 Kč", the button "Zaplatit 1 160 Kč". Stay on the gateway's page: the courts stay held, and "Kredit" shows the same balance. Open the checkout again: "Platba už probíhá", "Kredit 1 240 Kč použijeme, až platba proběhne.", with "Pokračovat v platbě" and "Zrušit platbu". After "Zaplatit" a court paid both ways reads "Zaplaceno kreditem" and "Zaplaceno online"; `Moje platby` has two receipts. Cancelling it now puts the card part on credit too, by the seeded rule: reseed before repeating.
- [ ] **Credit + desk:** the same four courts, "Na recepci při příchodu": "Potvrdit rezervaci", "Zbytek zaplatíte na recepci při příchodu."
- [ ] **The seeded Padel:** in nine days, "Zaplaceno kreditem · 300 Kč" and "Zaplaceno online · 100 Kč".
- [ ] **An unpaid booking:** with credit, its detail has "Zaplatit z kreditu …" as the filled button and "Zaplatit online …" under it. The tap pays what credit can; the rest stays due. The figure is the server's: `test-customer-limited` draws only what stands above the deposit, and with nothing above it, with credit off for the activity (Nastavení aktivity) or for a blocked customer there is no such button. A debt stays payable from credit and online in all three cases.
- [ ] **During a running payment:** leave a part-credit checkout on the gateway's page and open "Kredit" in another tab: under the balance, "Kredit {částka} použijeme, až platba proběhne.". A new checkout's tile reads "Kredit · k použití …"; with all of it held, the tile is off and says the same sentence.
- [ ] **A debt on the picker:** `test-customer-debt`: "Dlužíte 150 Kč…" with "Zaplatit z kreditu 100 Kč" and "Zaplatit online". Nothing moves until the tap; 50 Kč then stays owed and the online button stays. A reseed puts it back.
- [ ] **The limit:** `test-customer-limited`: the picker adds "Pro rezervaci online držte na kreditu aspoň 1 000 Kč." and "Dobít kredit". Top up 1 500 Kč: the block goes, and the tile reads "Kredit · k použití 500 Kč", "Použije 360 Kč · Záloha 1 000 Kč zůstává na kreditu". A price above 500 Kč leaves a rest to pay.
- [ ] **A figure that moved:** spend the credit in another tab, then pay here: "Zůstatek kreditu se změnil. Zkontrolujte částku.", the new figure, no money moved. Press again to go on.

### Kredit: what the demo data holds (on jih)

After `npm run seed`, on Sportcentrum Jih. Dobití: 500, 1 000, 2 000, 5 000 Kč, or 100 to 20 000 Kč of your own; it expires after 12 months with no visit; no payout. On Sportcentrum Sever: 10, 20, 50 EUR only, at the desk.

| Who | Balance | What it shows |
|---|---|---|
| `test-customer` | 1 240 Kč at Jih, 0 at Sever | Dobití Google Pay +2 000, Badminton −275, Vrácení storna +185, Squash −370, Padel −300. No debt. |
| `test-customer`'s Padel, in nine days | | 400 Kč, paid 300 from credit and 100 by card, two receipts |
| Eva Svobodová (desk) | 630 Kč | +1 000 online, −250 a booking, −120 the add-on and part of a booking, the rest in cash |
| Filip Novotný (desk) | 1 000 Kč | Topped up today in cash by `test-reception`, so "Platby dne" reads 4 hotově, 2 200 Kč |
| `test-customer-debt` | 100 Kč | Below the 150 Kč fee: the credit draws 100, and the debt stays |
| Ivana Bartošová (desk) | 100 Kč | Against a 400 Kč no-show fee |
| `test-customer-limited` | 0 | The 1 000 Kč deposit is not there, so the limit stands |
| Roman Šťastný (desk) | 500 Kč | Expires in 25 days: the next expiry run writes the warning |
| Marcela Holubová (desk) | 0 | 500 Kč already expired, and restorable |
| Zdeněk Kolář (desk) | 300 Kč | Warned 31 days ago: the next expiry run takes it |
| Bohumil Říha (desk) | 200 Kč | No e-mail, so never warned and never expires, though the date has passed |

- [ ] **Expiry:** `credit-expiry` moves money and never runs in the loop or on the live copy; a developer runs it by hand on a throwaway database. One warning, one expiry, Bohumil untouched. A reseed puts it all back. The date in the wallet, on the customer's card and in the mail is the day the money really lapses: the day after the last day, and never sooner than 30 days after the warning went out. A customer who books after the warning and then cancels or doesn't come, or an admin who changes the rule and changes it back, gets a new warning and 30 more days. With no e-mail the wallet names no rule at all.

### Permanentky: the customer's page (phone, tab "Kredit", then "Permanentky"; desktop, top bar)

- [ ] **The page:** `test-customer`: "Mix 8" with Squash 3 z 5, Tenis 2 z 2, Sauna 1 z 1, each with its bar. "Moje poukazy": Poukaz 1 000 Kč, ••••1000, zbývá 600 Kč, and no "Stáhnout PDF", because this seeded voucher has no PDF. "Skončené (1)" opens "Squash 5×", "Platnost skončila … zbývalo 2 z 5". On a desktop "Koupit" is cards beside what is held; on a phone a list under it.
- [ ] **Buy a pass:** "Mix 8" in "Koupit": "Shrnutí a platba", "5× squash, 2× tenis, 1× sauna", "Platí 6 měsíců od koupě", no countdown. "Kredit · zůstatek 1 240 Kč" is there, not chosen. "Zaplatit 1 800 Kč", "Zaplatit" on the gateway's page: "Zaplaceno", "Mix 8", "Platba online", "Zaplaceno 1 800 Kč", the document once it is rendered, "Moje permanentky". The new pass is on the page, and "Moje platby" names it.
- [ ] **Part by credit:** tap the credit tile: "Mix 8 1 800 Kč", "Z kreditu −1 240 Kč", "Zbývá doplatit 560 Kč", "Zaplatit 560 Kč". The return page has both lines, and the mail speaks of the 560 Kč only.
- [ ] **Whole by credit:** with enough credit the tile is already chosen, no other method shows, and the button reads "Zaplatit kreditem …". No gateway: the same page at once, "Z kreditu", and the mail reads "Zakoupili jste … z kreditu. Doklad je v příloze."
- [ ] **A voucher:** no credit tile. The return page says "PDF najdete v účtu, jakmile bude připravené."; on the page "Připravuje se" until `products-work` has run (up to 5 minutes), then its last four, "Stáhnout PDF", and the printed voucher.
- [ ] **A chosen start:** with the switch on Mix 8 (Produkty), its checkout has "Platí od", today by default, nothing earlier and nothing past the limit. Pick a later day: the line reads "Platí od … do …" from the server. After paying, the page shows Mix 8 with "Platí od …". A booking's checkout offers it for a court played on that day or later, even booked today, and doesn't offer it for a court before that day. A membership's free time reads the same, and its horizon reaches courts inside it before it starts; the days before its start stay at the sport's own horizon. A membership chosen inside the running one says "Začne až …, po konci toho současného."
- [ ] **Cancelled at the gateway:** "Platba je zrušená", "Peníze se nepohnuly a produkt jste nezískali.", "Zpět na permanentky". Nothing new on the page.
- [ ] **A live payment left open:** leave the gateway's page without an answer, buy again: the return page of the first payment with "Pokračovat v platbě".
- [ ] **A debt:** `test-customer-trusted` owes 400 Kč: at the top "Máte nezaplacený dluh. Online nakoupit můžete až po jeho zaplacení." and "Zaplatit dluh 400 Kč", which goes to Kredit. "Koupit" is there to read and opens nothing, and there is no "Prodloužit". The checkout's address opened directly has the same note and "Zaplatit" off.
- [ ] **Renew:** `test-customer-trusted`, once their 400 Kč is paid: "Členství roční", "Končí za 7 dní", "Prodloužit o rok · 4 800 Kč". The checkout reads "Platí od … do …" from the day after it ends; paid, the next period waits on the page with its own dates, no badge and no button. Its free Squash reads as any other pass.
- [ ] **A group already held:** `test-customer`, "Členství roční": "Členství v této skupině už máte."
- [ ] **Blocked by staff:** block a customer on their card: after the tap "Online platba je pro vás teď pozastavená…", the button off.
- [ ] **Sportcentrum Sever:** no gateway: "Koupit" lists Tenis 5× and Poukaz 20 €, "Koupíte na recepci", and they open nothing.
- [ ] **A centre with none of it** (archive every product under Produkty, archive the codes, and no voucher holds money): "Kredit" has no switch, `/credit/passes` goes to `/credit`, and checkout has no "Slevový kód nebo dárkový poukaz". A customer who holds something there, even something ended, still has the switch and sees it.
- [ ] **A centre with only vouchers** (archive its passes and memberships under Produkty; a customer who holds no pass or membership there): the switch reads "Kredit | Poukazy", the page is titled "Poukazy", and the way back after buying says "Moje poukazy". A customer who holds a pass there, even an ended one, still reads "Permanentky".

### Permanentky, členství, poukazy at the desk (`/customers`, as `test-reception` with the app code)

- [ ] **On the card:** "Permanentky a členství" lists passes with what is left and until when, memberships with "do …", and "Skončené (N)" behind a button. "Koupené poukazy" lists vouchers this customer bought; with none that block is gone. `test-customer` has both, Eva Svobodová has two passes.
- [ ] **Prodat produkt:** the one sale button on the card opens the dialog with nothing chosen and no way to pay yet. "Produkt" lists passes, memberships and vouchers under their headings. Mix 8: "5× squash, 2× tenis, 1× sauna", "Platí 6 měsíců od koupě". Type 2 000 into "Přijato hotově": "Vrátit" 200 Kč. Saved: the price, what was handed over, the change, and the receipt.
- [ ] **Platí od at the desk:** a pass or membership always has it, whatever its switch says: today by default, nothing earlier, no customer's limit. The line under it follows the day. Sold from a later day, the card reads "Platí od …" with no "Odečíst vstup" until then, while "Přijmout platbu" already offers it on a court played from that day on. "Vrátit a zrušit" gives everything back while no court stands on it. A voucher has no such field.
- [ ] **Part credit:** on `test-customer`, tick "Kredit" as well: "Z kreditu" 1 240 Kč and the rest in "Hotově". A voucher has no credit tile.
- [ ] **A voucher:** the same button, then a voucher under "Poukazy" in "Produkt"; the ⋯ menu sells nothing. After the sale "Vytisknout poukaz" downloads the PDF, once it is ready; until then "Poukaz se připravuje." The seeded voucher has no PDF, so it has no button.
- [ ] **A membership:** on someone without one its dates show. On `test-customer-trusted` it says it follows the running one, and the saved state has the dates. `test-customer` is refused: the group is already held.
- [ ] **Using a pass:** on the panel of an unpaid Squash booking of someone with a pass (`test-customer`), "Přijmout platbu" has a "Permanentka" tile above the methods. One tap draws the uses at once: the booking moves under "Permanentkou" with "Vrátit vstupy", and with nothing left "Není co přijímat."
- [ ] **The panel:** "Permanentka · 1 vstup" with "Vrátit vstupy" until the booking has ended; the hover card has a row too. "Vrátit vstupy" asks once, then the booking is unpaid again.
- [ ] **Using a voucher:** "Poukaz" in "Přijmout platbu" opens "Kód poukazu" and "Ověřit". `TEST-2026-DEV0-1000` reads "Poukaz ••••1000", "zbývá 600 Kč". A wrong code: "Tento kód neznáme." `LETO-4FX9M2KQ7T3H`: "Slevový kód na recepci použít nejde." Holding less than the sum, the rest goes to "Hotově". Platby dne then has a "Poukaz" row.
- [ ] **Odečíst vstup:** Sauna on a pass (Eva's Mix 8 2027) has the button, and asking for more than is left says so before anything is sent. As `test-centre-admin`, the row's ⋯ has "Upravit vstupy", which wants a reason; that is how a mistaken draw is undone.
- [ ] **Vrátit a zrušit, refused:** as `test-reception` the dialog says who may do it and has no confirm button. As `test-reception-refund`, Eva's Squash 10× says to cancel the bookings or give their uses back, with each booking as a link to its panel. A pass from a membership has no such action.
- [ ] **Vrátit a zrušit, done:** as `test-reception-refund`, `test-customer`'s Mix 8: "Vrátí se 1 350 Kč a zbývající vstupy propadnou.", "1 350 Kč na terminálu", a reason. It moves under "Skončené" as "Vráceno". A voucher goes the same way; a membership asks how much, "Nejvýš …", and "Členství skončí dnes."
- [ ] **Money back on a voucher:** as `test-reception-refund`, `test-customer`'s Badminton in eleven days: "Zrušit rezervaci" reads "400 Kč se vrátí na poukaz." with no "Kam vrátit". The voucher then holds 1 000 Kč.
- [ ] **Uses in the dialogs:** cancelling a booking on a pass: "Vstupy z permanentky (1) se vrátí." with no fee, "… se nevrací." with one. A move to a time the pass still fits: "Permanentka po přesunu", "Zbude zaplatit".
- [ ] **Paid beside a pass:** a booking on a pass with a paid add-on shows "Zaplaceno" for the add-on only, in the panel and in "Zrušit rezervaci". "Vrátit vstupy" reads "Zbude zaplatit" with what becomes payable.
- [ ] **A waiver with money on a voucher:** as a centre admin, cancelling at a fee a booking paid part by voucher: turn on "Prominout poplatek" and pick "Na kredit": the voucher's part still reads "se vrátí na poukaz", the rest "na kredit zákazníka".
- [ ] **A pass that has ended:** a finished booking on a pass since voided, or past its last day, marked as a no-show at no fee: the dialog reads "Vstupy z permanentky (1) se nevrací." The pass's balance does not move, and no use comes back.
- [ ] **Upravit vstupy:** the step stops at what was granted. Adding uses as "Vstřícnost" adds no money: with nothing paid left on the pass, "Vrátit a zrušit" is gone even though it shows uses. "Chyba při zápisu" after a mistaken "Odečíst vstup" puts its value back.

### Permanentky, členství, poukazy: what the demo data holds (on jih; the admin side is under Produkty, the customer's page and the desk's screens above)

After `npm run seed`, on Sportcentrum Jih. On sale online: Mix 8 (1 800 Kč), Mix 8 2027 (2 000 Kč), Squash 10× (2 900 Kč), Členství roční (4 800 Kč), Členství měsíční (249 Kč), Poukaz 500, 1 000 and 2 000 Kč. At reception also Padel ráno 8× (2 400 Kč). Squash 5× is archived. Sauna is a service with no courts, drawn at reception. Sportcentrum Sever sells Tenis 5× (60 €) and Poukaz 20 € at reception only: it has no gateway, so nothing is on sale online there.

| Who | Holds | What it shows |
|---|---|---|
| `test-customer` | Mix 8: Squash 3 of 5, Sauna 1 of 1, Tenis 2 of 2 | A 90-minute Squash draws 2 uses. The two played courts are behind it, so reception can void it (1 350 Kč back to the terminal) |
| `test-customer` | Squash 5×, 2 of 5 left, ended yesterday | Shown as expired, never offered at checkout |
| `test-customer` | Poukaz 1 000 Kč, 600 Kč left, code `TEST-2026-DEV0-1000` | Paid 400 Kč today for the Badminton in eleven days, so "Platby dne" reads 1 poukaz, 400 Kč. It has no PDF, as a voucher brought from an old system has none |
| `test-customer-trusted` | Členství roční, ending in 7 days; 2 of its 4 free half hours of Squash left | The next products run writes the reminder |
| Eva Svobodová (desk) | Mix 8 2027, bought at 1 800 Kč: 225 Kč a use, a new sale is 250 Kč | The price changed after the sale; hers did not |
| Eva Svobodová (desk) | Squash 10×, 9 of 10 left, with a court in eight days | Reception cannot void it until that use is given back |

Discount codes: `LETO-4FX9M2KQ7T3H`, 10 % on Squash, works today, no limit. `JARO20-7KQ4M2XP9T3H`, 20 % on Badminton, was valid last March, 49 of 50 used.

### Permanentka, slevový kód a poukaz at checkout

As `test-customer`, Squash on any day a week or more ahead, up to the booking window. Run the cases with money on a fresh seed: the seeded credit and voucher are spent by what you pay.

- [ ] **The pass offered:** "Platba" starts with "Permanentka Mix 8", "zbývá 3 z 5 vstupů · použije 1", not chosen. With 90 minutes it says "použije 2". MultiSport sits right under it where it is on: one tap picks one of them and leaves the other.
- [ ] **The pass covers all:** the other tiles and the code field go, the summary reads "Permanentka · 2 vstupy −480 Kč" and "Doplatit 0 Kč", the button "Potvrdit rezervaci". Tapping the tile off brings them back. After confirming, the pass reads 1 of 5 in "Moje rezervace" and the booking's detail has "Permanentka Mix 8 · 2 vstupy" and no "Platba".
- [ ] **One of two courts:** a court is covered whole or not at all. With 1 use left, Kurt 2 for 90 minutes and Kurt 3 for 60: "Permanentka · Kurt 3 · 1 vstup", "Zbývá doplatit 480 Kč", and the methods stay.
- [ ] **A discount code:** `LETO-4FX9M2KQ7T3H`: "Sleva 10 %, −32 Kč" under the field with "Odebrat", the summary and "Zaplatit 288 Kč" follow. The gateway takes 288 Kč.
- [ ] **A voucher:** `TEST-2026-DEV0-1000`: "Poukaz ••••1000, použije se 320 Kč", "Zbude 280 Kč". Covering everything it leaves no method and "Potvrdit rezervaci".
- [ ] **Everything at once:** pass, voucher, credit, the rest through the gateway, in that order in the summary. Four courts for two hours show voucher, credit and "Zaplatit 720 Kč" on a fresh seed.
- [ ] **What the field refuses, keeping what was typed:** anything made up "Tento kód neznáme.", `JARO20-7KQ4M2XP9T3H` "Platnost tohoto kódu skončila.", a second code of a kind "Jeden slevový kód už je použitý. Nejdřív ho odeberte.", a discount with a pass on, either way round, "Slevový kód nejde použít spolu s permanentkou." Ten wrong codes in a row: "Příliš mnoho pokusů. Zkuste to prosím za chvíli.", for 15 minutes for that account and address.
- [ ] **Never kept:** back from the gateway the pass is still on and the code has to be typed again. It appears in no address, and not in the browser's storage.
- [ ] **Sever:** no gateway and no paying at the desk online, so the page reads "Online tu zaplatíte jen poukazem. Jinak rezervujte přímo na recepci." with the field, and the button sleeps until a voucher covers it all. The seed has no voucher at Sever: sell one at the desk first.
- [ ] **The customer's cancel:** "Vstupy z permanentky (2) se vrátí." with no fee, "Vstupy z permanentky (2) se nevrací." with one. Paid by voucher and card: "… na kartu přes Comgate" or "… na váš kredit" as the centre refunds, and "… se vrátí na poukaz."; then the voucher reads what it had.
- [ ] **A discount code limited to one per customer:** start paying with it, stay on the gateway's page, and in another tab try it on another booking: "Tento kód je už vyčerpaný." Cancel the first payment and the code works again.
- [ ] **Must prepay with a pass on offer:** a customer who must prepay, at a centre with no gateway, with a pass on the sport: the button sleeps and a note says "Online tu zaplatíte jen permanentkou. Vyberte ji, nebo rezervujte přímo na recepci." A tap on the pass wakes it.
- [ ] **A product whose date passed while paying:** a product with "Do data" today, paid at the gateway after midnight: "Platbu vracíme", "Platba dorazila, ale produkt už nešlo vydat.", nothing new under "Moje permanentky", and the mail "Vracíme vaši platbu" with "Moje platby". "Moje platby" reads the same sentence.

### Paying a booking of several courts online

- [ ] **The whole order:** book two courts and pay at the desk. The order's card has one "Zaplatit online", and the opened order states the sum of both on it; the gateway takes that sum. A court's own address (`/bookings/<id>`) still says "Zaplatíte celou objednávku, tedy i Kurt 2." under the button; on a single court there is no such line.

- [ ] **Voiding:** needs `test-reception-refund` or a centre admin. A reseed puts every pass and voucher back, and takes away anything bought or drawn since.
- [ ] **A late cancellation:** `test-customer` has 1 strike, and 2 block online booking, so one late cancellation of a pass or voucher booking pauses online booking until the next reseed.
- [ ] **Membership at `test-customer`:** they are a permanent member of Členové by hand, so buying a membership answers that the group is already held. Use `test-customer-trusted`, once their 400 Kč is paid.

### Importing sports and courts (from the command line, on a test copy, never on the live one)

- [ ] **The report:** an `activities.csv` with Skvoš, Volejbal juniorky and Minigolf, and a `resources.csv` with antuka and Tartan: after `check`, the sheet "Upozornění" has one heading per case with its count, "Možná volleyball" beside the doubtful row, and neither the old names nor "Tartan" anywhere.
- [ ] **After `commit`:** in "Sporty a kurty" the sports are archived, with their names exactly as in the file. Restored, Skvoš has the squash icon and Minigolf the generic one; the court from Tartan reads "Tartan".
- [ ] **A sport or court you set up yourself:** with the same name in the file it keeps your sport and surface, whatever the file says, and the report says nothing about it.
- [ ] **A second run** of the same files reads "Written in this run: 0".

### A centre before opening (a centre moved in by the import tool; only once the live copy holds one)

- [ ] **Signed out, or as a customer:** the centre's address shows its logo, its name and "Tady se brzy otevírá rezervace.", with no menu. Signed out the link reads "Přihlásit se"; a customer who signs in stays on this page and the link reads "Odhlásit se".
- [ ] **As the centre's staff with the app code:** the normal staff app, with "Centrum ještě není spuštěné…" above every page but Check-in. The logo leads to the page above, whose link now reads "Zpět do aplikace".
- [ ] **Platform console:** the centre reads "Před spuštěním", the filter of the same name finds it, and its only status action is "Pozastavit".
- [ ] **Imported data at the desk:** a profile reads "Importovaný profil · od …" under its contact line. A past imported booking's panel has "Zaplaceno ve starém systému za objednávku", the whole order's sum on each of its bookings.
- [ ] **Imported passes and vouchers at the desk:** a customer card lists an imported pass with its uses left, and a draw or a booking by it works. A voucher from the old system works by its code, in any case. Imported products wait archived until the admin restores them.
- [ ] **Ending something from the old system, as `test-centre-admin`:** on the card, a pass's or membership's ⋯ reads "Ukončit bez vrácení". Vouchers are under the customers list, "Poukazy z předchozího systému (N)". The dialog says no money comes back and asks only a reason. The code then reads as used up at the desk and online, and with no open-ended voucher left Poukazy can be switched off.
- [ ] **Documents and money from the old system:** on the card's "Platby" and in the customer's "Moje platby", after the payments, each document the old system issued: "Faktura", "Doklad o platbě" or "Opravný doklad", "<datum> · z předchozího systému", the total, and the number as a link to its PDF, or "<číslo> · bez PDF" when none came. A booking paid partly there and partly by card online, cancelled by the customer where the centre refunds to the original payment: the sheet lists the card part ("na kartu přes Comgate"), the credit part, and "… bylo zaplaceno ve starém systému, proto se vrací na kredit."
- [ ] **Audit log, as `test-centre-admin`:** the import's steps read in words ("Krok: Ověření zapsaných dat"), never as a raw token.

### Centrum bez rezervací ("Boulder Stěna", on `http://stena.localhost:4173`)

Rezervace, Poukazy a slevové kódy, Kredit and Benefitní karty are off here; Permanentky, Online platby, Studentský status and Check-in are on. Every other centre has everything on. The screens follow these switches: what a switched-off module owns isn't in the menu, on the customer's card or in a dialog.

**What it holds:**

- **Services:** Bouldering and Lezení na laně, neither bookable. No courts and no price lists.
- **On sale:** "10 vstupů" (10× Bouldering, 1 900 Kč, 6 months, online and at reception), "1 vstup" (1× Bouldering, 220 Kč, no time limit, at reception only), "Měsíční členství" (1 490 Kč).
- **`test-customer`:** "10 vstupů" with 7 of 10 left, and a verified student status for another 200 days.
- **`test-reception`, `test-centre-admin`:** staff here too, with the same app codes as at Jih.
- **At reception, with no account:** Hana Nová (a pass ending in 5 days and Měsíční členství), Filip Konečný (only a pass that ended 10 days ago), and today's two earlier entries: Ondřej Malý from "10 vstupů" and Karolína Veselá on Měsíční členství.

**Where to look:**

- [ ] **Signed out:** the home page has "Koupit" instead of "Rezervovat", with the three products. "1 vstup" reads "Koupíte na recepci". Under the tiles, one line says student status is verified at reception. No link anywhere offers a booking.
- [ ] **As `test-customer`:** no calendar and no booking item in the navigation; the entry code is on the phone. Buying "10 vstupů" online goes through the test gateway and adds a pass.
- [ ] **As `test-reception`:** the app opens on the entry desk with today's two entries. Choosing a customer or scanning a code gives one of:
  - `test-customer`: an entry is taken at once, and 6 of 10 are left. "Vrátit vstup" gives it back the same day.
  - Hana Nová: asks what to take, with the membership first.
  - Filip Konečný: nothing to take, and says which pass ended when.
  - Ondřej Malý: says the entry was already taken today.
- [ ] **As `test-reception`, a customer's card:** "Přijmout platbu" and "Prodat produkt"; no "Nová rezervace". No bookings, no history, no limit, no credit row. In a pass, "Odečíst vstup" on every service. "Přijmout platbu" and "Prodat produkt" offer Hotově and Terminál only. The ⋯ menu says "Zablokovat online nákupy", as that's what a block still stops. A verified student keeps "Ověřit: Studenti".
- [ ] **The customer list:** no Kredit and no Rezervací column, and on a phone no credit figure.
- [ ] **As `test-centre-admin`:**
  - **Sporty** (`/admin/resources`): titled "Sporty", two sports with no captions, the selected one's name and ⋯ and one line, "Bez kurtů a rezervací. Vstup se odečítá z permanentky na recepci." No courts, no add-ons, no "Rezervuje se", no save button. "Nový sport" asks the sport and its name.
  - **Otevírací doba:** the centre's week and "Výjimky". No court closures and no choice of court.
  - **Produkty:** the tabs Permanentky and Členství, nothing else. A link to `/admin/products/vouchers`, `/codes` or `/credit`: the first two land on Permanentky, the last says the page isn't there. A pass's "Prodávat online" says "zaplatí kartou". A membership has no "Rezervovat dopředu" and no "Hodiny zdarma".
  - **Skupiny zákazníků:** the caption doesn't speak of a price list. "Do konce platnosti dokladu" is still there, as Studentský status is on.
  - **Firma a platby:** the gateway stays, as Online platby is on. "Sazbu jednotlivého ceníku…" is gone.
- [ ] **A desk check with no phone:** the seed's fixed entry codes are `STENA_ENTRY_CODES` in `api/prisma/seed/stena.seed.ts`, one per seeded person. Feed one to the desk's scanner as if a phone showed it.
- [ ] **As `test-platform-admin`:** the console lists Boulder Stěna with "Vypnuto: Rezervace, Poukazy a slevové kódy, Kredit, Benefitní karty". No off module reads "Vypnuto, ale".
- [ ] **Fresh demo data:** `npm run seed` gives all of this back, including any entries you took today.
- [ ] **Another combination, on a copy you can spare:** in the console's "Moduly", with Online platby off at a centre, "Firma a platby" is the documents alone and "Prodávat online" goes. With Kredit off, the card has no credit row and no "Dobít kredit", the dialogs no credit tile, and "Kam vrátit" is gone from a refund. With Passes and Poukazy off and Kredit on, "Produkty" is the credit settings with no tabs.

## 3. Coming next (not testable yet)

- **The pass, membership and voucher screens:** the same; the figures above are what they will show.


## 4. If something looks wrong

- Tell me what you did and what you expected; a screenshot helps.
- "Centre not found" means you opened plain `localhost`. Use `jih.localhost`.
- If no e-mail arrives at all, the job that sends them may have stopped. Tell me and I'll restart it.
- If you're signed out unexpectedly after I restart Keycloak, sign in again. That is expected in dev.
- The "?" test-account list on the Keycloak sign-in pages is built from §1. When §1's accounts or keys change, update that list with it: run `npm run keycloak-theme` in `web/` and commit `keycloak/themes/bookthesport/login/bts-test-accounts.ftl` (a web test fails until you do).
