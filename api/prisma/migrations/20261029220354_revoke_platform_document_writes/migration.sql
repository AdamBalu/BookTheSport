-- agent-stack:hand-sql (ADR-0010): grants, not expressible in schema.prisma. Review finding 4 of 20261029212514_centre_look:
-- the platform role (BYPASSRLS) gets the same write limits as bts_app, so the immutability of Documents (ADR-0025
-- draft) and the append-only audit log (XC-26, ADR-0028 draft) hold for every runtime role, not only the tenant one.
REVOKE UPDATE ON document FROM bts_platform;                     -- immutable: a new upload is a new Document
REVOKE UPDATE, DELETE ON audit_log_entry FROM bts_platform;      -- append-only audit log
