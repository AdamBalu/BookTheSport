# Production server: from the dev copy to a production configuration

Date: 2026-11-20 · Owner of the design: software-architect · Server: Hetzner CAX21 (arm64), 2.29.190.65, Helsinki.
Status: decided, not started. Every choice below is made; the owner's list is §7.

Today the server runs a copy of the dev setup (ENV=development, Keycloak `start-dev` on H2, Mailpit, the fake
Comgate on 8091, `vite preview`, host-built npm, `/opt/bts/ops/public-proxy.mjs` rewriting every `*.localhost`,
`localhost:8180` and `127.0.0.1:8091` URL, `trial-uri-sync.mjs` patching redirect URIs, tokens with
`iss=http://localhost:8180/...`). The goal is a real production configuration on the same server, with the demo
centres, the trials and their data working throughout, then Google sign-in, real e-mail, later Comgate and the app.

## 1. Target topology

| Host | Serves |
|---|---|
| `<slug>.bookthesport.com` (demo centres, `trial-<6>` trials, later real centres) | web SPA; `/api/*` → api (prefix stripped, Host kept) |
| `auth.bookthesport.com` | Keycloak, realm `bookthesport` only. `/admin*` and `/realms/master*` answer 404 publicly |
| `platform.bookthesport.com` (`PLATFORM_HOST`) | platform console + `/api/*`; behind Cloudflare Access except `/api/trials*` (the site's sign-up) |
| `bookthesport.com`, `www` | the marketing site, unchanged (not on this server) |
| `pay.bookthesport.com` | retired in phase 1 (the simulator page moves to `<centre>/pay/test/:ref`) |

Decisions:
- **Containers, one compose project `bts`**, files in the repo under `ops/prod/` (`compose.yml`, `Caddyfile`,
  `keycloak/Dockerfile`, `crontab`, `env.js`, `api.env.example`). Images are built on the server (native arm64)
  from the `/opt/bts/app` checkout, which stays only as build context and for `prisma migrate deploy` / `seed:demo`
  (Prisma CLI and ts-node are dev dependencies, not in the image). Services:
  - `postgres` — postgres:17-alpine on the **existing volume** (`external: true`, today's `bookthesport_postgres-data`),
    `127.0.0.1:5432`. A second database `keycloak` with its own role, created once.
  - `keycloak` — image `FROM quay.io/keycloak/keycloak:26.4`, `kc.sh build --db=postgres --health-enabled=true`,
    theme copied in; runs `start --optimized` with `KC_HOSTNAME=https://auth.bookthesport.com`,
    `KC_HOSTNAME_ADMIN=http://localhost:8180`, `KC_HOSTNAME_BACKCHANNEL_DYNAMIC=true`, `KC_HTTP_ENABLED=true`,
    `KC_PROXY_HEADERS=xforwarded`, DB env from `/opt/bts/secrets/keycloak.env`. Published `127.0.0.1:8180` only
    (admin console through `ssh -L 8180:127.0.0.1:8180`).
  - `api` — `api/Dockerfile`, `env_file: /opt/bts/secrets/{api,smtp,turnstile}.env` (the owner's values stay in
    files only the owner writes; `google.env` is read by kcadm, never by the api); `127.0.0.1:8080` for curl evidence.
    Bind mounts `/opt/bts/data/{documents,snapshots,import}` → `/var/lib/bookthesport/*` (owned 1000:1000).
  - `worker` — same api image, target `worker` (adds a pinned, checksum-verified supercronic); runs
    `ops/prod/crontab` (`node dist/cron/<name>.js` per line, supercronic's default forbids overlap). Replaces
    `notifications-loop.mjs` and the hourly trial timer: holds-expire 60 s, notifications-send 30 s,
    booking-reminders 30 s, payments-work 60 s, booking-complete 5 min, products-work 5 min, trial-lifecycle hourly,
    web-hosts-ensure hourly, daily: student-status-expiry, customer-anonymise, account-erasure-finish,
    credit-expiry, comgate-ips-check, import-purge, staff-role-reconcile.
  - `web` — `web/Dockerfile` made multi-stage (builds `dist/` itself); `ops/prod/env.js` mounted at `/env.js`.
  - `caddy` — plain HTTP on `127.0.0.1:4444`, **the port the tunnel already targets**, so the cut-over needs no
    Cloudflare change. Host/path routing only; no body or header rewriting. It overwrites `X-Forwarded-For` with
    `CF-Connecting-IP`, sets `X-Forwarded-Proto https`, adds `X-Robots-Tag: noindex` on every centre host (all are
    demo or trial until the first real centre; that change removes it per host), 404s Keycloak admin paths.
- **Caddy, not cloudflared ingress rules:** the noindex header, the Keycloak admin block and `/api` prefix stripping
  need a proxy; the tunnel keeps one rule `*.bookthesport.com → http://127.0.0.1:4444` and stays the only entry
  (no open ports). `public-proxy.mjs` and `trial-uri-sync.mjs` are deleted after the rollback window.
- Mailpit, the fake Comgate process and `vite preview` do not exist in production.

## 2. ENV and online payments in demos and trials

**`ENV=production`.** Stage would pin the same things (Comgate URL, Turnstile, keys), and this server gets real
users (Google sign-in, real e-mail) and later real money, so it is production. Consequence: the fake Comgate is
unreachable by config (`COMGATE_API_URL` pinned, loopback notify IPs refused). There is **no sanctioned config to
keep the simulator**; we build the in-process simulator first, widened from trials to demo centres:

- **New `CentreKind.demo`** (ADR draft P-1). A demo centre is a sales demo: like a trial it can never go live,
  sends no e-mail (its seeded contacts include real venues' addresses: `info@orlak.cz`, `rezervace@tenisparadise.cz`)
  and may use the simulator; unlike a trial it never expires or purges. The rule everywhere is `kind <> standard`.
- **Trial design task A8 + W2, widened**: `trial_simulator` accepted on `kind in (trial, demo)` (service guard +
  the BEFORE INSERT/UPDATE trigger); go-live, `GATEWAY_WENT_LIVE` switch and `PAYMENTS_LIVE_ALLOWED` refuse with
  409 `TRIAL_RESTRICTED` (trial) / `DEMO_RESTRICTED` (demo). Hosted page `/pay/test/:ref` on the centre's own host.
- **Order: phase 1 (code) lands on today's dev-copy server first**, demos are switched to the simulator there, and
  only then does the configuration change (phase 3). The cut-over then changes topology and config, not behaviour,
  and the same code runs on both sides of the rollback line.

## 3. Data migration

- **App database: as is.** Same volume, same rows; `prisma migrate deploy` of phase 1's additive migrations runs
  in phase 1. DB role passwords (dev values) are rotated when the old setup is removed (rotating earlier would break
  the rollback `.env`).
- **Keycloak H2 → PostgreSQL, by export/import** (no H2 migration tool exists). With the old Keycloak stopped (H2
  locks its file): `kc.sh export --realm bookthesport --users realm_file --file /export/bts.json` in a one-off
  container on the H2 volume. The file carries users with password hashes, OTP credentials, required actions, role
  mappings, clients and their secrets, flows and the theme setting. Then in the new image:
  `kc.sh import --file /export/bts.json --override true` against the `keycloak` database, then `start --optimized`.
  Sessions are not exported: everybody signs in again once (accepted). The H2 volume is never modified.
- **Issuer** becomes `https://auth.bookthesport.com/realms/bookthesport`: api `ISSUER` that value,
  `JWKS_URI=http://keycloak:8080/realms/bookthesport/protocol/openid-connect/certs`,
  `KEYCLOAK_BASE_URL=http://keycloak:8080`, `KEYCLOAK_PUBLIC_ORIGIN=https://auth.bookthesport.com`; web `env.js`
  `OIDC_AUTHORITY` the issuer, `PLATFORM_HOST: 'platform.bookthesport.com'`. Old tokens fail 401 (accepted).
- **Redirect URIs:** api `CENTRE_BASE_DOMAINS=bookthesport.com`, `PUBLIC_WEB_SCHEME=https`, no
  `PUBLIC_WEB_PORT`. One `node dist/cron/web-hosts-ensure.js` adds `https://<slug>.bookthesport.com/*` for every
  centre and trial; trials register their real host from then on (`ensureWebRedirectHosts`), so `trial-uri-sync`
  ends. Then remove every `*.localhost` and `127.0.0.1` entry from the web client by kcadm (they never return).
- **Realm hardening after import (kcadm, ops):** rotate the `bookthesport-api-admin` secret into `api.env`; realm
  SMTP (§5); `test-platform-admin` disabled (password = username and a derivable OTP secret must not hold
  `platform_admin` on the internet); the owner's own platform admin created by e-mail invitation. Demo `test-*` and
  demo-account users stay (their grants are on demo centres only).
- **Files:** copy `api/.data/{documents,snapshots,import}` to `/opt/bts/data/*` (originals stay for rollback).
- **Keys:** production refuses every dev key, so new ones are generated on the server straight into `api.env`
  (`openssl rand -base64 32`, never printed): `SNAPSHOT_ENCRYPTION_KEY`, `PAYMENT_SECRET_KEYS`,
  `IMPORT_TOMBSTONE_KEY`, `VOUCHER_CODE_PEPPER`, `TRIAL_CLIENT_HASH_KEY`. Effects, all accepted: pre-cut-over
  snapshots unreadable; sealed merchant secrets unreadable (none needed after the simulator switch); demo voucher
  codes miss until `seed:demo` re-issues them (task A-D2); trial caps reset.
- Other production values: `TRUST_PROXY=1`, `PAYMENT_EGRESS_IPS=2.29.190.65`,
  `TRIAL_SIGNUP_ORIGINS=https://bookthesport.com,https://www.bookthesport.com`,
  `TRIAL_SIGNUP_SITE_HOSTS=bookthesport.com,www.bookthesport.com`, `TRIAL_SIGNUP_ENABLED=true`,
  `MAP_TILE_USER_AGENT="BookTheSport/1.0 (+https://bookthesport.com)"`, `PAYMENTS_LIVE_ALLOWED=false`,
  `LOG_BODY_ENABLED=false`, `LOG_SENTRY_DSN` the placeholder until a Sentry project exists (optional, later).

## 4. Google sign-in (phase 4, after the cut-over)

Owner, in Google Cloud Console (project "BookTheSport"):
- Google Auth Platform → Branding: app name `BookTheSport`, support e-mail, home page `https://bookthesport.com`,
  authorised domain `bookthesport.com`, developer contact. **No logo** (a logo triggers brand verification).
  Audience: External, then "Publish app" (scopes `openid email profile` are non-sensitive: no review).
- Clients → Create: type **Web application**, authorised redirect URI exactly
  `https://auth.bookthesport.com/realms/bookthesport/broker/google/endpoint` (no JavaScript origins needed).
- Paste the client ID and secret into `/opt/bts/secrets/google.env` on the server (§7).

Realm (ops by kcadm, then exported into `keycloak/realm-export.json` without the secret, so dev matches):
- Identity provider `google`: `trustEmail=true`, sync mode `IMPORT`, scopes `openid email profile`,
  first-login flow `bts first broker login`, post-login flow `bts broker staff otp`.
- `bts first broker login` = Keycloak's default copy with Review Profile on `missing`: a new person gets an account
  with a verified e-mail and no form. **An existing account with the same e-mail is linked only after proof**
  (Keycloak's "Verify existing account by e-mail" or the password): auto-linking would hand a Google user any
  unverified local account pre-registered with their address. This is the "link by verified e-mail".
- `bts broker staff otp`: conditional subflow, Condition – user role `staff` → OTP Form. Staff (and platform
  admins, a composite of staff) still give an OTP after Google; a staff member without OTP gets `CONFIGURE_TOTP`.
- Theme (W-G1): `login.ftl` and `register.ftl` render `social.providers` as one "Pokračovat přes Google" /
  "Continue with Google" button per the design language, copy in `messages_*.properties`.

## 5. E-mail

**Brevo** (France, EU data, SMTP relay, free 300 mails/day, then a paid plan when volume needs it).
- Owner: Brevo account → Senders, Domains → add `bookthesport.com` → copy the records Brevo shows into Cloudflare
  DNS: the `brevo-code` TXT, the two DKIM CNAMEs (`brevo1._domainkey`, `brevo2._domainkey`, **DNS only, not
  proxied**), SPF — merge into the one existing `v=spf1` TXT if any (`include:spf.brevo.com`; never two SPF
  records), DMARC `_dmarc` TXT `v=DMARC1; p=quarantine; rua=mailto:<owner mailbox>`. Then SMTP & API → SMTP key.
  `trial.bookthesport.com` keeps its null MX.
- api: `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`, `SMTP_SECURE=false` (STARTTLS, which production
  requires), `SMTP_USER`/`SMTP_PASSWORD` from Brevo, `MAIL_FROM_ADDRESS=no-reply@bookthesport.com`.
- Keycloak realm SMTP (kcadm): same host and port, `starttls=true`, `auth=true`, from `no-reply@bookthesport.com`,
  display name `BookTheSport`.
- Suppression: trials and demo centres send nothing from the api (outbox rows `skipped/suppressed`, `kind <> standard`).
  Keycloak mail (verify e-mail, reset password, invitations) is per person and is sent.

## 6. Phases, runbook, tasks

**Phase 1 — code, deployed to today's server with `deploy-server.sh` (no downtime).**

| # | Owner | Task | Risk | Real-runtime acceptance |
|---|---|---|---|---|
| A-D1 | api-dev | `CentreKind.demo` (+ migration, ERD delta: enum value and a `## Design choices` line "Demo centres are ordinary tenants with `kind = demo`: never live, no api e-mail, simulator allowed; no entity added"); `kind <> standard` in mail suppression, go-live / switch / live-allowed refusal (`DEMO_RESTRICTED`), custom-domain and import refusals as for trials; `centre-context.kind` | high (migration, money) | As `test-centre-admin` after A-D3 on `jih`: go-live → 409 `DEMO_RESTRICTED`; a booking leaves its outbox row `suppressed` |
| A8 | api-dev | Trial design A8, guard widened to `trial, demo`; its module path added to `e2e/affected-map.json` `highRiskPaths` | high (money) | As a demo customer on `victoria`: online pay → `/pay/test/:ref` → Pay → booking paid, receipt; a `standard` centre refused |
| W2 | web-dev | Trial design W2 `/pay/test/:ref` (Pay / Decline / Cancel, rally loader) | high (money flow) | `agent-browser` on the public `victoria` host: book, pay, Pay, back paid; Decline leaves it unpaid |
| A-D3 | api-dev | `dist/cron/demo-adopt.js <slug…>`: idempotent; refuses a centre that went live; sets `kind=demo`, clears `custom_domain`, moves gateway accounts of `kind <> standard` centres to `trial_simulator` (and the trial sample writer stops sealing a Comgate secret), ends in-flight fake-Comgate payments through the normal cancel path | high (money, tenancy) | Run on the server for all 14 public centres; `psql`: no `comgate` account on a non-standard centre; a pre-existing pending payment ended `cancelled` |
| A-D2 | api-dev | `seed:demo` allowed under `ENV=production` only with `DEMO_SEED_ALLOWED=true`, only for centres it creates or finds as `kind=demo`; re-issues demo voucher codes with the current pepper | medium | On the server after the cut-over: `seed:demo` re-run, a demo voucher code redeems |
| A-W1 | api-dev | api Dockerfile target `worker` (supercronic) + `ops/prod/crontab`; web-dev: multi-stage `web/Dockerfile` | medium | `docker compose -p bts build` on the server; worker log shows each task's first run |
| W-G1 | web-dev | Keycloak theme: Google button (`social.providers`), cs + en copy (phase 4) | low | Keycloak login page on `auth.` shows the button once the IdP exists, none before |

Then ops (main thread): run A-D3 for the 14 slugs, stop `bts-gateway`, drop the `pay` rule from the old proxy.
No new module boundary, so no dependency-cruiser rule. ADR drafts for `/wiki-sync`: **P-1** "Demo is a centre kind:
never live, no api mail, simulator allowed" and **P-2** "Production runs on one server as compose + Caddy behind the
Cloudflare tunnel; Keycloak on `auth.` with PostgreSQL"; `.wiki/dev-environment.md` gains a "Production server"
section.

**Phase 2 — preparation (no downtime), main thread on the server.**
1. Commit `ops/prod/*`; build all images; create the `keycloak` database and role; write `/opt/bts/secrets/*.env`
   (chmod 600, root) with generated keys; owner pastes SMTP/Turnstile values (§7); Brevo domain shows "authenticated".
2. Rehearsal: stop the old Keycloak for one minute, copy its H2 volume, start it again; export from the copy, import
   into a scratch `keycloak_rehearsal` database, start the new Keycloak on a spare loopback port and check:
   a demo user's password and a staff OTP work, the issuer is `https://auth...`. Drop the scratch database.
3. Owner: Cloudflare Access application on `platform.bookthesport.com` (§7) — the console is never reachable without it.

**Phase 3 — cut-over (one night slot, ~15 min of sign-in and ~5 min of page downtime).**
1. Backups: `pg_dump -Fc` of `bookthesport`, tar of the H2 volume, of `api/.data`, copies of `api/.env` and the
   systemd units into `/opt/bts/rollback/<date>/`.
2. Stop old Keycloak → export (§3) → import into `keycloak` → start the new `keycloak`; kcadm: SMTP, admin-client
   secret rotation, disable `test-platform-admin`, invite the owner.
3. Stop `bts-api bts-web bts-notifications`, the trial timer, `trial-uri-sync`, `public-proxy`; `docker compose down`
   of the old project (volume kept). Copy `api/.data/*` → `/opt/bts/data/`.
4. `docker compose -p bts up -d postgres api web caddy` (Caddy takes 127.0.0.1:4444); `web-hosts-ensure` once;
   remove the `*.localhost` URIs; `up -d worker`.
5. Acceptance (main thread, evidence into the run report): discovery `issuer` is `https://auth.bookthesport.com/...`;
   `auth.../admin` → 404; `agent-browser` on `victoria`: sign in as a demo customer, book, pay through `/pay/test`,
   paid; `jih` staff sign-in with OTP; a new trial from the site opens on its host and signs in with no URI patch;
   `curl -I` a trial host → `x-robots-tag: noindex`; `platform.` → Cloudflare Access prompt, `POST /api/trials`
   from the site works; Keycloak "forgot password" to the owner's mailbox arrives with DKIM/SPF pass; worker log
   shows `notifications-send` settling demo rows as `suppressed` with no SMTP error.

**Rollback (any time within 7 days):** `docker compose -p bts down` (volumes kept), start the old compose project
and units and `public-proxy` on 4444, restore `api/.env`. Same database and same code (phase 1), so no data revert;
lost on rollback: Keycloak users and changes made after the cut-over, and files uploaded since (rsync
`/opt/bts/data/documents` back). After 7 good days: delete the old units, proxy, sync script, H2 volume and
`*.localhost` leftovers; rotate the DB role passwords.

**Phase 4 — Google sign-in** (§4; no downtime): owner creates the client, ops configures the IdP and flows, W-G1 ships.
Acceptance: on `victoria` "Continue with Google" with a fresh Google account → signed in, account created; with an
address that has a local account → confirmation e-mail, then linked; a staff Google login asks for the OTP.

**Phase 5 — later, separate designs:** real Comgate (merchant contract, security review, then
`PAYMENTS_LIVE_ALLOWED=true` per XC-23; real centres are `standard` and get no noindex); the store app (mobile client
redirect URIs and app links on `bookthesport.com`, EAS build); Sentry EU project; backups off the server (nightly
`pg_dump` + `/opt/bts/data` to a Hetzner Storage Box) — the last should come soon after phase 3.

## 7. What the owner does

1. **Brevo:** create the account, add the domain `bookthesport.com`, copy its DNS records into Cloudflare (§5),
   create an SMTP key, and paste user + key into `/opt/bts/secrets/smtp.env` on the server (`nano`, two lines:
   `SMTP_USER=`, `SMTP_PASSWORD=`).
2. **Turnstile:** if the server's current `.env` holds a `1x000…`/`2x000…` testing secret, copy the real secret of
   the widget `0x4AAAAAAGIwGkq00oywKE4k` (Cloudflare → Turnstile) into `/opt/bts/secrets/turnstile.env`
   (`TURNSTILE_SECRET_KEY=`), with `bookthesport.com` and `www.bookthesport.com` as its hostnames.
3. **Cloudflare Access:** Zero Trust → Access → Applications: self-hosted `platform.bookthesport.com`, policy Allow
   = your e-mail; a second application for `platform.bookthesport.com/api/trials` with a Bypass policy (Everyone).
4. **Cut-over slot:** say which night; afterwards accept the platform-admin invitation e-mail, set your password and OTP.
5. **Google (phase 4):** create the OAuth client per §4 and paste `GOOGLE_CLIENT_ID=` and `GOOGLE_CLIENT_SECRET=` into
   `/opt/bts/secrets/google.env`.
6. Optional, any time: a privacy-policy page on the site (needed before real customers, and for Google brand
   verification if a logo is ever added) and a Sentry EU project.
