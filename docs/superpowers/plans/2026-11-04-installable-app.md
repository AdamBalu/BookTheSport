# Installable web app (PWA), change spec

Card: [.wiki/features/installable-app.md](../../../.wiki/features/installable-app.md). Status: requested 2026-11-04, not yet planned.

## Context

Spec §1.2 puts "the mobile app (Expo) and the installable web app" in P7. On 2026-11-04 the owner chose the installable web app instead of a native app: updates reach users as soon as the site is deployed, with no store review or publishing.

## Requested change

1. **One app per centre.** Every centre host (`<slug>.<base domain>`, or its custom domain) serves its own web app manifest: the centre's name and short name, icons made from its logo (or a generated letter mark when it has none), theme and background colour from its look, `display: standalone`, start URL the centre's home. The platform console host serves its own manifest for staff of the platform.
2. **Install offer.** On Android and desktop Chrome, a small, dismissible offer to install, shown once a customer has signed in or booked, never on first visit. On iPhone, where the browser can't prompt, the same place shows one line: Share → "Přidat na plochu". A dismissal is remembered per device.
3. **Offline.** A service worker caches the app shell so the installed app opens without a connection and says it's offline, instead of a browser error page. No data is written while offline. (Open question on the card: whether the last loaded bookings and the booking QR are also kept.)
4. **Updates.** When a new version is deployed, the open app shows a quiet "Nová verze je k dispozici" with "Obnovit"; the next open loads it anyway. Never reload under a user mid-flow (checkout, payment return).
5. **Staff.** The staff side of a centre installs the same way (same host, same manifest); the install offer is shown to staff too.
6. **Not in this cut.** Push notifications; store publishing; removing the `mobile/` workspace.

## Screens

The install offer, the iPhone hint, the offline state and the "new version" prompt have no frames. Decision for implementation: a scoped manual edit of `docs/html/files/mockups.html` adds them as new frames under `screen-public-home` and `screen-customer-nav` before any code, in the existing design language.

## Acceptance

- Lighthouse "installable" passes on a centre host; two centres installed side by side show their own name, icon and colour.
- Offline open shows the offline state, not a browser error.
- A deploy shows the update prompt in an open installed app, and never interrupts checkout or payment return.
- Strict fidelity against the new frames; copy via `t()` in cs and en; touch targets ≥ 44 px.

## Implementation notes (running)
