-- Dev stack only (ADR-0010): the database roles the api runs as. Runs once, on the first start of an empty volume
-- (`docker compose down -v && docker compose up -d` to re-run). Password = username, never used outside this stack.
-- bts_app: the runtime login, subject to row level security. bts_platform: BYPASSRLS, for the platform module only.
-- A volume created before bts_identity_writer existed needs it by hand (`CREATE ROLE bts_identity_writer NOLOGIN;` as
-- the owner): migration 20261029184852 refuses to run without it. No migration creates roles.
-- Migrations grant the roles their privileges; the owner (POSTGRES_USER) runs migrations and the seed.
CREATE ROLE bts_app LOGIN PASSWORD 'bts_app';
CREATE ROLE bts_platform LOGIN BYPASSRLS PASSWORD 'bts_platform';
-- bts_identity_writer: owner of the SECURITY DEFINER app_sync_user_account; never logs in (ADR-0018 draft).
CREATE ROLE bts_identity_writer NOLOGIN NOBYPASSRLS;
