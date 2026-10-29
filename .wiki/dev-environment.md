# Dev environment

Stack-up commands, ports and test identities for BookTheSport. Seeded by `/setup-project` from the scaffold reports (2026-10-29).

## Stack up

```bash
docker compose up -d                    # repo root: PostgreSQL + Keycloak (realm "bookthesport" imported on first start)
docker compose ps                       # wait for both "healthy"
cd api && cp .example.env .env          # once; placeholders only
npm install && npm run migrations:run   # runs as the owner via MIGRATION_DATABASE_URL
npm run seed                            # idempotent demo centres jih, sever, skript (dev/test/local only)
npm run start:dev                       # bind address is HOST in .env (ADR-0013)
cd web && npm run dev                   # Vite on :5173; open http://jih.localhost:5173 (sever, skript too)
cd mobile && npm run web                # RN Web on :8081
# realm re-import or new roles init script: docker compose down -v && docker compose up -d (wipes the dev DB)
cd e2e && npm run test:web              # Playwright regression specs against the running stack
```

## Ports

| Service | Port |
|---|---|
| PostgreSQL: db `bookthesport`; owner `bookthesport` (migrations, seed); runtime role `bts_app`; platform role `bts_platform` (BYPASSRLS); password = username, created by `docker/postgres/init/01-roles.sql` | 5432 |
| Keycloak (admin console admin/admin, dev only) | 8180, health 9180 |
| api (`/health`, `/swagger`) | 8080 |
| web (Vite; `/api` proxied to `API_PROXY_TARGET`, default `http://localhost:8080`, Host kept) | 5173 |
| mobile (RN Web) | 8081 |

## Test users

Realm `bookthesport`; clients `bookthesport-web` and `bookthesport-mobile` (public, PKCE S256). Password = username.

| User | Role |
|---|---|
| test-user | USER |
| test-tech-admin | TECH_ADMIN |
| test-products-admin | PRODUCTS_ADMIN |

The roles are the scaffold's placeholders, replaced by the BookTheSport role model in the first feature that needs it.

Dev token for curl:

```bash
curl -s -X POST http://localhost:8180/realms/bookthesport/protocol/openid-connect/token \
  -d grant_type=password -d client_id=bookthesport-web \
  -d username=test-products-admin -d password=test-products-admin
```

## Centres in dev

Seeded centres: `jih` (CZK, cs, custom domain `sportcentrum-jih.test`), `sever` (EUR, en), `skript` (name contains `<script>`, for XC-19). Web: `http://<slug>.localhost:5173`; bare `localhost` shows "Centre not found". api directly: `curl localhost:8080/c/jih/centre-context` (path prefix, dev only) or `-H 'Host: jih.localhost'`. api env keys: `HOST`, `CENTRE_BASE_DOMAINS`, `CENTRE_PATH_PREFIX_ENABLED`, `TRUST_PROXY`, `RATE_LIMIT_*` (see `api/.example.env`).

## Caveats

- Agents cannot stop processes (the permission classifier blocks it): start dev servers bounded, e.g. `timeout 900 node dist/main` or `timeout 900 npx vite`.
- agent-browser has hung after the Keycloak redirect; the built-in browser pane or Playwright (`E2E_BROWSER_CHANNEL=chrome`) are the fallbacks for real-login checks.
- If an old Vite holds `[::1]:5173`, bind a new one to `127.0.0.1` and use `E2E_HOST_RESOLVER_RULES='MAP *localhost 127.0.0.1'`.
