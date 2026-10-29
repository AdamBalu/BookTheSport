-- Dev stack only (ADR-0010): the database roles the api runs as. Runs once, on the first start of an empty volume
-- (`docker compose down -v && docker compose up -d` to re-run). Password = username, never used outside this stack.
-- bts_app: the runtime login, subject to row level security. bts_platform: BYPASSRLS, for the platform module only.
-- Migrations grant both roles their privileges; the owner (POSTGRES_USER) runs migrations and the seed.
CREATE ROLE bts_app LOGIN PASSWORD 'bts_app';
CREATE ROLE bts_platform LOGIN BYPASSRLS PASSWORD 'bts_platform';
