# Design language

- **Owner:** Adam Balušeskul. Defined 2026-10-29 in a visual session where the owner reacted to live samples.
- **Scope:** app-agnostic. It is written so it can move to its own repository when a second app uses it. BookTheSport applies it as its base design (ADR-0002); a centre's brand colour is the one thing that changes per tenant.
- **Markers:** **(owner)** = chosen by the owner from live samples. **(call)** = filled in by the author to complete the system, consistent with the owner's choices; overrule freely.

## 1. The feeling

**A soft winter breeze (owner).** Moving through the app feels light, calm and fresh, never cheap.

1. **Fast is felt, not seen (owner).** Content appears immediately. Motion only accompanies what is already there. It never makes anyone wait and never blocks a tap.
2. **Soft, not flickery (owner).** Things settle into place slowly at the end of their movement. Nothing snaps, pops, bounces or flashes.
3. **Big and reachable (owner).** Large cards and buttons, placed where the hand expects them, so everything is fast to reach.
4. **Room to breathe (owner).** Use the available space, but give every component its own air.
5. **Seasoning, not decoration (owner).** Small animations here and there make the page feel alive. Each one has a reason: it confirms, it guides, or it shows a change.
6. **Quiet ground, one voice (call).** Neutral, cool surfaces carry no colour of their own, so the brand accent is the one thing that speaks. One filled accent element per view.
7. **Not cheap means restraint (call).** No gradients for their own sake, no glow, no heavy shadows, no random timings. Every value comes from this document.

## 2. Colour

### 2.1 Fresh snow (light) (owner)

| Token | Value | Use |
|---|---|---|
| `canvas` | `#F7F9FB` | Page background |
| `surface` | `#FFFFFF` | Cards, chips, inputs |
| `text` | `#14202B` | Primary text |
| `text-muted` | `#5B6B7A` | Secondary text, captions |
| `border` | `#E3E8ED` | Rare hairlines, such as dividers in dense tables (call) |
| `shadow-card` | `0 1px 2px rgba(20,32,43,.06)` | Card lift: barely visible |
| `control-edge` | `#7E8C99` | The 1 px inset edge of a button without an accent fill: at least 3:1 on every surface (owner, 2026-11-02) |
| `control-disabled` | `#EEF1F4` | A disabled button's fill, under `text-muted` at least 4.5:1 (owner, 2026-11-02) |
| `raised` | `#FFFFFF` | Floating surfaces: popovers, dropdowns, menus, date and time pickers (owner, 2026-10-30) |
| `raised-edge` | `#DCE2E8` | The 1 px inset hairline around a raised surface (owner, 2026-10-30) |
| `shadow-raised` | `0 18px 40px -18px rgba(20,32,43,.45)` | Under a raised surface, with the hairline (owner, 2026-10-30) |

### 2.2 Winter night (dark) (owner)

| Token | Value | Use |
|---|---|---|
| `canvas` | `#0E141A` | Page background |
| `surface` | `#17202A` | Cards, chips, inputs |
| `text` | `#E8EEF3` | Primary text |
| `text-muted` | `#93A2B0` | Secondary text |
| `border` | `rgba(255,255,255,.08)` | Rare hairlines (call) |
| `shadow-card` | `inset 0 0 0 1px rgba(255,255,255,.05)` | Cards are edged, not shadowed |
| `control-edge` | `#7C8B99` | The 1 px inset edge of a button without an accent fill: at least 3:1 on every surface (owner, 2026-11-02) |
| `control-disabled` | `#28323D` | A disabled button's fill, under `text-muted` at least 4.5:1 (owner, 2026-11-02) |
| `raised` | `#1F2A36` | Floating surfaces: one step lighter than `surface`, so a popover over a card reads as above it (owner, 2026-10-30) |
| `raised-edge` | `rgba(255,255,255,.12)` | The 1 px inset hairline around a raised surface (owner, 2026-10-30) |
| `shadow-raised` | `0 18px 40px -14px rgba(0,0,0,.65)` | Under a raised surface, with the hairline (owner, 2026-10-30) |

Dark mode follows the device setting by default; the user can override it, and the choice is remembered (owner).

### 2.3 Accent (the brand colour)

The accent is a single colour, supplied per product or per tenant. The reference accent used in every sample is teal.

| Token | Light | Dark | Rule |
|---|---|---|---|
| `accent` | `#0F7C6E` | `#35B3A1` | Dark mode uses a lighter step of the same hue, so it keeps contrast on the dark canvas (owner) |
| `on-accent` | `#FFFFFF` | `#06201C` | Text on a filled accent. Chosen automatically: dark text on light accents, white on dark ones (call) |
| `accent-tint` | `#EEF7F5` | `#13302D` | Hover and selected backgrounds: the accent mixed about 7% into the surface (light) or about 18% into the surface (dark) (call) |
| `success-tint` | `#E3F4F0` | `#123A33` | Calm confirmed state, such as a booked button (owner, from the confirm interaction) |
| `balance-gradient` | `135deg`, `accent` to `accent` with 30% `#000000` (oklab) | `135deg`, `accent` to `accent` with 30% `#FFFFFF` (oklab) | The customer's wallet balance, and nothing else (owner, 2026-11-01). The far stop moves away from `on-accent`: towards black under a light `on-accent`, towards white under a dark one, in either theme. Every point therefore reads at least as well as the plain fill, which already reaches AA |

Any accent must reach WCAG AA contrast against `on-accent`. If it can't, the tooling derives the nearest compliant step and says so (call).

### 2.4 Status colours (call)

Distinct from the accent, so status never reads as brand.

| Token | Light | Dark |
|---|---|---|
| `success` | `#1E8E5A` | `#4CC38A` |
| `warning` | `#B7791F` | `#E0A84B` |
| `danger` | `#C2413A` | `#F07167` |

Status colours appear as text, icons and tints of themselves, rarely as large fills.

### 2.5 Court surfaces (call, owner's court map 2026-10-31)

Used only on the court map's little courts, always beside the surface's name, so colour never carries the meaning alone.

| Token | Light | Dark |
|---|---|---|
| `court-clay` | `#C8673F` | `#B8633F` |
| `court-hard` | `#3F7CAC` | `#4A83B0` |
| `court-concrete` | `#8A949E` | `#6F7B87` |
| `court-carpet` | `#8C5A8F` | `#94649A` |
| `court-artificial-grass` | `#4E9A5B` | `#4A9157` |
| `court-wood` | `#C79A5B` | `#A98450` |
| `court-sand` | `#E0C27C` | `#BFA567` |
| `court-other` | `#A9B4BE` | `#5F6C78` |
| `court-none` (no stated surface) | `#E3E8ED` | `#2C3845` |
| `court-line` (the court's white lines) | `rgba(255,255,255,.85)` | `rgba(255,255,255,.65)` |
| `court-line-pale` (on `court-none`, `court-other`) | `rgba(20,32,43,.38)` | `rgba(255,255,255,.5)` |
| `court-line-sand` (on `court-sand`) | `rgba(20,32,43,.45)` | `rgba(20,32,43,.5)` |
| `court-face` (the court inside its run-off) | `rgba(255,255,255,.16)` | `rgba(255,255,255,.08)` |

The little court is one shared drawing (owner, 2026-10-31): from above, 2:1, 1 px lines with a 2 px net and posts, service lines, on the surface's colour; simple enough to read as an icon. It is the same for every sport: it shows the surface, and the sport's own icon names the sport. The court icon of the icon set draws the same court.

## 3. Typography

**Manrope (owner)**, self-hosted, with Czech and Slovak diacritics. Fallback: `system-ui, sans-serif`.

| Role | Size | Weight | Line height | Notes |
|---|---|---|---|---|
| Page title | 22 px | 700 | 1.25 | Letter spacing -0.01em (owner, from samples) |
| Card title, time | 18 px | 700 | 1.3 | The most important number on a card (owner, from samples) |
| Body | 16 px | 400 | 1.5 | (call) |
| Button | 16 px | 700 | 1 | (owner, from samples) |
| Label, price | 15 px | 600 | 1.4 | (call) |
| Caption, secondary | 13 px | 400 | 1.4 | Muted colour (owner, from samples) |
| Large figure | 34 px | 700 | 1.1 | Totals and prices that animate. Tabular numbers (owner, from samples) |

Numbers that change or line up use tabular figures. Sentence case everywhere (call).

## 4. Shape and space (owner)

| Token | Value |
|---|---|
| `radius` | 16 px for cards, buttons, chips and inputs |
| `radius-container` | 24 px for sheets and phone-sized panels (call) |
| `card-padding` | 16 px |
| `gap` | 10 px between sibling elements |
| `section` | 20 px between sections |
| `button-height` | 52 px for primary buttons; never under 44 px for any target |
| `chip` | padding 10 × 13 px (60% × 80% of the card padding) |

Layout uses the full width available, then gives components air through `gap` and `section`, never through empty columns (call). The main action sits at the bottom of the screen on phones, within thumb reach (call).

## 5. Motion

### 5.1 Base values (owner, tuned live)

| Token | Value |
|---|---|
| `ease` | `cubic-bezier(.22,1,.36,1)`: fast start, long soft settle |
| `enter-duration` | 470 ms |
| `enter-stagger` | 45 ms between siblings |
| `enter-rise` | 6 px upwards, with opacity 0 → 1 |
| `state-duration` | 300 ms for colour and background changes |
| `press` | scale to 0.985 over 140 ms. Wide fields and dropdown triggers take no scale, only the `accent-tint` fill (owner, 2026-10-30) |
| `hover` | soft tint (`accent-tint`); no lift, no outline |
| `track-in` / `track-out` | 60 ms / 120 ms, linear: hover in dense grids the pointer sweeps across (calendars, timelines, tables). Owner: a slower fade-out made the highlight trail behind the cursor |

### 5.2 Signature interactions (owner)

1. **Select.** The card settles into `accent-tint` with a 1.5 px inset accent ring, and a check mark grows in from 50% to full size inside a circle that fills with the accent. All over `state-duration`.
2. **Confirm.** The button keeps its width: it reserves the wider of its two labels from the start, so the success state never shifts the layout (owner). The label fades out over 160 ms; the button calms into `success-tint` with accent-dark text; the new label (a check and "Booked") rises in over `enter-duration`.
3. **Number glide.** A changing number (price, total, balance) counts to its new value over `enter-duration` with an ease-out curve, instead of jumping.

### 5.2.1 A success: a top-up and a booking (owner, 2026-11-02)

A top-up: on the return page, once the server says the money is here, once per payment. No particles or confetti (owner). Delay and duration from that moment: a 22 % accent tint and the accent circle filling it from the centre, 0 / 420 ms, `cubic-bezier(.3,1.3,.5,1)`; the check drawing itself, 260 / 340 ms, `cubic-bezier(.65,0,.3,1)`; the mark settling to 1.06 and back, 500 / 320 ms; one 3 px ring, 500 / 440 ms, scale 1 to 1.42, opacity .55 to 0; the balance card and the button arriving, 160 / 470 ms; the count-up from the balance before, 460 / 1050 ms, ending in a 1.04 settle of 340 ms. Transforms and opacity, plus `stroke-dashoffset` for the check. Reduced motion: the finished state with a plain fade.

A confirmed booking ("Rezervováno", and "Zaplaceno" after paying a booking online) uses the same mark and timings at the state badge's 64 px, once per order within 15 minutes of its confirmation, and only while every booking of the order stands confirmed. Under it the page follows at 40 ms and then every 45 ms, title, code, details, actions, each a 470 ms rise of 8 px, all done by 645 ms; the desktop's one card only fades, 300 ms from the start. No count-up. Reduced motion: the finished state with no animation at all.

### 5.3 Page entrance and loading (owner, 2026-11-01)

The owner disliked two things: a skeleton flashing for a moment and then snapping to content of another size, and a fast page blinking in. One shared mechanism replaces both, on every page (`ShellOutlet` and `LoadSwap`).

| Token | Value | Use |
|---|---|---|
| `pageEnter` | 200 ms, `ease` | How long a page's content takes to enter, and a skeleton's crossfade to content |
| `pageRise` | 5 px upwards, with opacity 0 → 1 | The settle of the entrance. Transform and opacity only; nothing remains when it ends |
| `pageStagger` | 30 ms between a page's main blocks, 3 steps at most | The whole entrance ends within 260 ms |
| `skeletonDelay` | 150 ms | Until then a loading area stays blank at its reserved size |
| `skeletonMin` | 250 ms | A skeleton that showed stays at least this long |

- **When it runs:** on arriving at a screen and on first load, also a fast one. Not on a background refetch, a tab or filter change inside a screen, rows updating, or a dialog opening (dialogs have their own motion). Tabs by route count as one screen.
- **A skeleton that showed** crossfades to the content: opacity only, no second entrance on top. A cached page appears with the arrival's entrance only, and a later fast load in the same place shows no motion.
- **Skeletons match** the real content's size and position, so nothing jumps; they reuse the real styles and typography. Text that needs no data (a page's title and caption, the calendar's legend) is the real text in the skeleton. Where length varies, a card keeps its usual height (`CardBone`) and a list a stable guess at its rows. A block that exists only with data (the duplicates banner) gets no reserved room.
- **A skeleton in a branch of its own** (`LateSkeleton`, when the content has its own motion) has the same delay and, through `useSkeletonHold` on the branch's condition, the same minimum, so an answer just after the delay can't flash it.
- **Content is clickable from the first frame.** Nothing waits for the animation.
- A block holding a fixed layer (the court map, the floating summary) only fades, since a transform would move that layer while it plays.
- `prefers-reduced-motion`: none of it. Content simply appears.

### 5.3.1 Load-in map (superseded inside pages, owner 2026-11-01)

Inside a page the shared entrance above replaces this map: lists, tiles, calendars and timelines no longer stagger on their own. What opens with its own motion keeps it: dialogs, sheets, dropdown panels, date pickers, docks and the booking panel. The original map:

| Element | How it enters |
|---|---|
| Lists, card grids, stat tiles, table rows, time-slot chips, legends, selectable option groups | Children rise in one after another, 45 ms apart |
| Reception day view, fully booked day, search overlay calendar | Bookings enter column by column (one step per court) |
| Reception week view | Bookings enter day by day |
| Customer timeline | Runs and court labels enter row by row (one step per court) |
| Dialogs, bottom sheets, dropdown panels, date pickers, docks | The surface itself fades in with an 8 px rise |
| Numbers that change (price, total, balance) | Glide to the new value (signature interaction 3) |

Never animated: hover, selection, anything re-rendered because the user interacted (changing length, switching a day already on screen), and content that is already visible. Elements end in their natural state, so deliberate styling such as faded past bookings is kept.

### 5.3 Rules (call)

- Animate only `transform`, `opacity` and colours. Never animate layout (width, height, top, left).
- Entering lists stagger at most the first 8 items; the rest appear with the last of them.
- A loading indicator (the page loader, a field's loader) appears only if loading takes longer than 300 ms, then stays at least 400 ms. That prevents the flicker the owner disliked. Skeletons use `skeletonDelay` and `skeletonMin` instead (see above); a button's loader waits 150 ms (5.5).
- Leaving elements fade out in 160 ms; nothing slides away.
- Interaction is never blocked by animation: a tap during an animation acts immediately.
- Hover feedback must keep up with the pointer. Single cards and buttons use `state-duration`; anything the pointer sweeps across (calendar slots, timeline cells, table rows) uses `track-in`/`track-out`, so no trail of fading highlights is left behind.
- `prefers-reduced-motion`: rises and scales are dropped; opacity and colour changes stay, at half duration.

### 5.4 Ambient motion: sign-in court lights (owner, 2026-10-30)

The one ambient animation in the product. Behind the sign-in pages (BG3, the court in perspective), faint points of light in the centre accent run slowly along the court lines. It stays barely visible and never asks for attention.

| Value | Setting |
|---|---|
| Lights | 3, each on its own cycle of 31, 34 and 37 s, so the combination does not visibly repeat. Each cycle holds two passes with rests between them, so usually one or two lights are on screen |
| Pass | 8-14 s along 2-4 connected line segments (sidelines, service lines, net, net posts, baseline), constant speed (54 viewBox units/s wide, 50 phone), linear |
| Fade | in over 1.0 s at the start of a pass, out over 1.4 s at its end |
| Head | 18 px soft glow: solid core to 12%, 55% accent at 32%, 18% at 62%, transparent at the edge (owner: a touch more glow) |
| Trail | One soft streak: 38 blurred beads 30 ms apart (about 1.1 s, 70-80 px at desktop speed) that overlap at any size and pixel density, shrinking from 8 to 6 px, opacity 0.6 easing to 0.05 so the tail lingers (owner: longer, longer-lasting trail; discrete beads read as dashes on a 4K screen) |
| Peak | 20% at the core (dark 23%; raised by the owner 2026-10-30), against the court lines' 4% (dark 5%); the whole light is capped by one group opacity, so overlapping beads never exceed it |
| Routes | Outer lines only, chosen to stay clear of the sign-in card and the top bar at every desktop size |
| Reduced motion | No lights at all; the static court stays |

Only `transform` and `opacity` animate, on the compositor; no script, no main-thread loop.

### 5.5 Loader: the rally (owner, 2026-11-01)

There are no circle spinners. What waits shows a ball rallying between two rackets, in `currentColor` and deliberately small ("it shouldn't be shouting so loud"). Code: `components/motion/Loader`.

| Where | Size | Head / handle / string stroke | Ball | Strings |
|---|---|---|---|---|
| A page | 120 × 60 px | 3 / 3.8 / 0.9 | 4.4 | 4 × 5, opacity 0.5 |
| A big button (52–56 px tall) | 52 × 26 px | 3.4 / 4.2 / 1.9 | 6 | 2 × 2, opacity 0.8 |
| A small button (44 px tall) | 44 × 22 px | 3.8 / 4.6 / 2.2 | 7 | 2 × 2, opacity 0.8 |

Strokes and radii are in the 120 × 60 viewBox; the owner's ratio is 52 × 26 on 56 px and 38 × 19 on 36 px, and the app's smallest button is 44 px.

- **Motion.** 540 ms per crossing, the ball linear from x 31 to 89 and back, on a shallow parabola that meets each racket at the centre of its head. Within the first and last 8 % of a crossing the ball squashes, 30 % narrower and 22 % taller. Each racket pivots at the end of its handle: the receiver waits until 45 % of the crossing and tilts back 18° by 82 % (smoothstep), the hitter follows through to 18° by 10 % and is back by 40 %. Both are at 0° at contact. Transforms only, in CSS, with no render per frame.
- **Dots.** The neutral form: three dots in a soft wave, same sizes and colour. The rally shows at a centre with at least one active racket sport: bookable, not archived, with a live court, and either a racket preset or a custom sport marked as one. Every other centre, the platform console and any moment before the centre is known get the dots. One hook decides (`useLoaderVariant`), from `offers.racketSport` in the boot script, so no request is made and nothing waits. The value is per page load.
- **A button that waits** shows the loader in place of its label (`components/Button`, `useBusyControl`). It keeps its exact size, look and focus, and is never greyed. A second click does nothing from the first moment, `aria-busy` is on, and the label stays the accessible name. The loader appears after 150 ms and stays at least 400 ms, so a quick answer shows nothing. The label returns at once for a confirm (5.2/2). Per-field autosave keeps its own loader-to-check indicator.
- `prefers-reduced-motion`: a still pose with the ball in mid-air, or still dots, and only the opacity breathing.

## 6. Components (call, following the above)

- **Cards** are the main container: `surface`, `radius`, `card-padding`, `shadow-card`. In light mode, cards, lists, tables and selectable cards add a 1 px `border`-colour ring before the shadow (owner, 2026-10-30: the shadow alone was too faint); dark mode and controls keep `shadow-card` only.
- **Every floating panel uses the elevated surface** (owner, 2026-10-31): popovers, dropdowns, menus, pickers, search results, hover cards and the floating booking summary all take `raised`, the `raised-edge` hairline and `shadow-raised`, in both themes, never `surface`.
- **Settings forms autosave per field** (owner, 2026-10-30): a field shows a loader, then a check, or an X with the error in a tooltip; no dirty badge, no "Uložit změny" button. Dialogs keep an explicit confirm. The status takes no layout space (owner, 2026-10-31): the control ends on the row's right edge as if there were no status, and nothing moves when it fades in or out. It sits just left of the control, vertically centred; on a phone, left of a stepper, a toggle or "Upravit", in the label's line; inside a cell at its start, except the benefit-card name, whose text can fill it and which has it left of the cell; on a card title at the title row's end; after the last word of a sentence that flows on (retention). The X keeps its tooltip and 44 px target.
- **No explainer cards and no KPI or stat tiles** (owner, 2026-10-30): a concept is at most one caption; a number is at most an inline count.
- **Buttons:** one filled accent button per view; secondary buttons are `surface` with text in `text` and the `control-edge` (owner, 2026-11-02: canvas and surface are too close for a fill alone); a disabled button keeps the edge on `control-disabled` with `text-muted` words; tertiary are text-only in `accent`.
- **Chips** (dates, filters): `surface` at rest, filled `accent` when selected.
- **Inputs:** `surface`, `radius`, 52 px tall, a 1.5 px `accent` ring on focus.
- **Icons:** outline style, 1.5 px stroke, rounded joins, 20 px in text and 24 px standalone, in `text` or `text-muted`.
- **One icon, one meaning** (owner, 2026-11-03): an icon names one thing across the app, and a thing has its own drawing rather than a generic stand-in. The set's own marks: booking rules a clipboard with a clock (`RulesIcon`), a refund a banknote with a back arrow (`RefundIcon`), the customer's bookings a calendar with a check (`BookingsIcon`; a plain calendar books), a customer group two people in a frame (`GroupIcon`; two people alone are customers, one a person or staff, three the group-class sport), a membership a rosette (`MembershipIcon`; a ticket is a pass, a gift a voucher), merging duplicates two lines joining into an arrow (`MergeIcon`), a centre's modules two switches (`ModulesIcon`), a note a folded sheet (`NoteIcon`), settings a cog (`SettingsIcon`; the sun is outdoor and the light theme), credit a wallet with a clasp (`WalletIcon`), a benefit card a card with a heart (`BenefitCardIcon`; a plain card pays). The dev showcase sheet draws them all.
- **Sport icons:** each preset has its own drawing and a custom sport the generic pennant (`SportIcon`). They name a sport wherever one is chosen or listed: home tiles, sport dropdowns, the sports list. A court keeps the court icon, as that names a court.
- **Empty states:** a muted icon fitting the subject, one short line, and one action where there is one (owner 2026-11-19); no cards, no illustrations beyond the icon.

## 7. Machine-readable tokens

The values above as one object, for seeding `web/src/app/tokens.ts`, `mobile/src/app/tokens.ts` and the mockups.

```json
{
  "font": { "family": "Manrope, system-ui, sans-serif" },
  "color": {
    "light": { "canvas": "#F7F9FB", "surface": "#FFFFFF", "text": "#14202B", "textMuted": "#5B6B7A", "border": "#E3E8ED",
               "raised": "#FFFFFF", "raisedEdge": "#DCE2E8",
               "accent": "#0F7C6E", "onAccent": "#FFFFFF", "accentTint": "#EEF7F5", "successTint": "#E3F4F0",
               "success": "#1E8E5A", "warning": "#B7791F", "danger": "#C2413A" },
    "dark":  { "canvas": "#0E141A", "surface": "#17202A", "text": "#E8EEF3", "textMuted": "#93A2B0", "border": "rgba(255,255,255,.08)",
               "raised": "#1F2A36", "raisedEdge": "rgba(255,255,255,.12)",
               "accent": "#35B3A1", "onAccent": "#06201C", "accentTint": "#13302D", "successTint": "#123A33",
               "success": "#4CC38A", "warning": "#E0A84B", "danger": "#F07167" }
  },
  "shadow": { "cardLight": "0 1px 2px rgba(20,32,43,.06)", "cardDark": "inset 0 0 0 1px rgba(255,255,255,.05)",
              "raisedLight": "0 18px 40px -18px rgba(20,32,43,.45)", "raisedDark": "0 18px 40px -14px rgba(0,0,0,.65)" },
  "type": {
    "pageTitle": { "size": 22, "weight": 700, "lineHeight": 1.25, "letterSpacing": "-0.01em" },
    "cardTitle": { "size": 18, "weight": 700, "lineHeight": 1.3 },
    "body": { "size": 16, "weight": 400, "lineHeight": 1.5 },
    "button": { "size": 16, "weight": 700, "lineHeight": 1 },
    "label": { "size": 15, "weight": 600, "lineHeight": 1.4 },
    "caption": { "size": 13, "weight": 400, "lineHeight": 1.4 },
    "figure": { "size": 34, "weight": 700, "lineHeight": 1.1 }
  },
  "space": { "radius": 16, "radiusContainer": 24, "cardPadding": 16, "gap": 10, "section": 20, "buttonHeight": 52, "minTarget": 44 },
  "motion": { "ease": "cubic-bezier(.22,1,.36,1)", "enter": 470, "stagger": 45, "rise": 6, "state": 300, "trackIn": 60, "trackOut": 120, "pressScale": 0.985, "press": 140, "exit": 160, "loaderDelay": 300, "loaderMin": 400, "skeletonDelay": 150, "skeletonMin": 250, "pageEnter": 200, "pageRise": 5, "pageStagger": 30, "pageStaggerSteps": 3 }
}
```
