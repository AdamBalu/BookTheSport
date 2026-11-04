# Installable web app (PWA)

**Slug:** `installable-app`
**Release:** P7
**Status:** Discovery
**Owner agents:** software-architect, web-dev, api-dev
**Fidelity:** inherit

## Spec refs

- §1.2 P7, "The mobile app (Expo) and the installable web app, in the centre's look" `[REQUESTED — not yet in spec §2.X]`: the owner chose the installable web app in place of a native app (2026-11-04).
- Requested: each centre's site installs as its own app (name, icon, theme colour from the centre look), opens full screen, keeps a working shell offline, and updates itself on next open with a quiet "new version" prompt. Customer side first; the staff side installs too. No store publishing. Push notifications are not in the first cut.

## Mockup anchors

- [`screen-public-home`](../docs/html/files/mockups.html#screen-public-home): the page a customer installs from.
- [`screen-customer-nav`](../docs/html/files/mockups.html#screen-customer-nav): the tab bar the installed app opens on.
- TBD, see the change-spec doc: the install offer, the offline state and the "new version" prompt have no frames yet.

## Requested UI change

See [docs/superpowers/plans/2026-11-04-installable-app.md](../docs/superpowers/plans/2026-11-04-installable-app.md).

## Dependencies

- [[centre-look]]: name, logo and colours feed each centre's app manifest and icons.
- [[platform-foundation]]: one site per centre host, so each host is its own installable app.

## Open questions

- The `mobile/` Expo workspace: kept or dropped once the installable app lands. Dropping it is an ADR superseding the stack-lock's mobile part.
- iOS: install is manual (Share → "Přidat na plochu"); whether the site shows a one-line hint on iPhone.
- Offline scope: the app shell only, or also the last loaded "Moje rezervace" and the booking QR.

## ADRs affecting this feature

- none yet

## Seed data requirements

- jih with its logo and accent colour, and stena with a different look, so two installed apps show different names, icons and colours side by side.

## Notes

- 2026-11-04, submitted via /change-request. Owner, verbatim: "yeah Id say let's do mobile app as PWA - ive had great experience with it, you can update it whenever and dont have to publish the changes each time on stores (it updates the website, not the app itself)".
