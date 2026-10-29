# Dev environment

Stack-up commands, ports and test identities for BookTheSport. Seeded by `/setup-project` from the scaffold reports (2026-10-29).

## Stack up

```bash
docker compose up -d                    # repo root: PostgreSQL + Keycloak (realm "bookthesport" imported on first start)
docker compose ps                       # wait for both "healthy"
cd api && cp .example.env .env          # once; placeholders only
npm install && npm run migrations:run
HOSTNAME=0.0.0.0 npm run start:dev      # Git Bash/Linux shells export HOSTNAME; override it (see open-questions.md)
cd web && npm run dev                   # Vite on :5173 (must be 5173 or 4173 for the Keycloak redirect URIs)
cd mobile && npm run web                # RN Web on :8081
# realm re-import after editing keycloak/realm-export.json: docker compose down -v && docker compose up -d (wipes the dev DB)
```

## Ports

| Service | Port |
|---|---|
| PostgreSQL (db/user/password `bookthesport`) | 5432 |
| Keycloak (admin console admin/admin, dev only) | 8180, health 9180 |
| api (`/health`, `/swagger`) | 8080 |
| web (Vite) | 5173 |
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
