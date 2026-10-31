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
-- bts_customer_search: owner of the SECURITY DEFINER app_customer_search (customers design §5); never logs in, reads
-- only the columns the search needs, and filters by app.centre_id itself. BYPASSRLS needs a superuser, so it is
-- provisioned here, never by a migration; the owner must be a member for the ownership change. An older volume needs
-- both statements by hand, as the owner: migration 20261030134620_customers refuses to run without them.
CREATE ROLE bts_customer_search NOLOGIN BYPASSRLS;
GRANT bts_customer_search TO CURRENT_USER;
-- bts_customer_erasure: owner of the SECURITY DEFINER app_account_erasure_state and app_detach_customer_booking_events
-- (customer-data-gdpr design §3.3); never logs in, holds column grants only. An older volume needs both statements by
-- hand, as the owner: migration 20261031120000_customer_data refuses to run without them.
CREATE ROLE bts_customer_erasure NOLOGIN BYPASSRLS;
GRANT bts_customer_erasure TO CURRENT_USER;
-- bts_import: what the import tool writes as (data-migration design §4, plan P3). NOLOGIN and no BYPASSRLS, so forced RLS
-- binds every chunk. It inherits bts_app; bts_platform may only SET ROLE to it: with INHERIT it would regain through
-- bts_app what it was denied (UPDATE on document, DELETE on the append-only tables). This role must exist on every
-- cluster, before migration 20261101110100_import_tables, which refuses to run without it. This file only runs on a new
-- volume, so any cluster already running (an older dev volume, stage, production) needs these three statements by hand,
-- as the owner.
CREATE ROLE bts_import NOLOGIN NOBYPASSRLS;
GRANT bts_app TO bts_import;
GRANT bts_import TO bts_platform WITH INHERIT FALSE, SET TRUE;
