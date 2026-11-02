/** ERD `SnapshotKind`: a manual export, the automatic one before a restore, or (XC-27) before an import. */
export enum SnapshotKindEnum {
  MANUAL = 'manual',
  PRE_RESTORE = 'pre_restore',
  PRE_IMPORT = 'pre_import',
}

/** ERD `SnapshotStatus`: `expired` once retention deleted the archive. */
export enum SnapshotStatusEnum {
  RUNNING = 'running',
  READY = 'ready',
  FAILED = 'failed',
  EXPIRED = 'expired',
}

/** ERD `RestoreStatus`. */
export enum RestoreStatusEnum {
  RUNNING = 'running',
  COMPLETED = 'completed',
  FAILED = 'failed',
}

/**
 * Why a data job failed (`failureCode`). Upper-case like `ErrorCode`, whose values it reuses where a job fails for the
 * same reason a request would; the web maps both through `errors.<CODE>`.
 */
export enum DataJobFailureEnum {
  /** The api stopped while the job ran (marked at the next boot). */
  INTERRUPTED = 'INTERRUPTED',
  /** The archive failed authentication: tampered, another key or another format. */
  ARCHIVE_INVALID = 'ARCHIVE_INVALID',
  /** The archive or the restored rows do not match the manifest's per-table counts. */
  COUNTS_MISMATCH = 'COUNTS_MISMATCH',
  SNAPSHOT_SCHEMA_MISMATCH = 'SNAPSHOT_SCHEMA_MISMATCH',
  CENTRE_NOT_SUSPENDED = 'CENTRE_NOT_SUSPENDED',
  CENTRE_SLUG_TAKEN = 'CENTRE_SLUG_TAKEN',
  CENTRE_DOMAIN_TAKEN = 'CENTRE_DOMAIN_TAKEN',
  RESTORE_ACCOUNT_CONFLICT = 'RESTORE_ACCOUNT_CONFLICT',
  /** A merchant's secret in the archive is sealed under a key no longer in the keyring: nothing changed. */
  PAYMENT_KEY_MISSING = 'PAYMENT_KEY_MISSING',
  /** Keycloak could not answer which accounts of the archive are gone: nothing changed. */
  IDENTITY_UNAVAILABLE = 'IDENTITY_UNAVAILABLE',
  /** The data is restored, but erasures made since the snapshot are not applied again: the centre stays suspended. */
  ERASURE_REAPPLY_FAILED = 'ERASURE_REAPPLY_FAILED',
  /** The data is restored behind a switch to live, but its test money is not taken back: the centre stays suspended. */
  TEST_MONEY_VOID_FAILED = 'TEST_MONEY_VOID_FAILED',
  /** Anything unexpected; the log has the details. */
  INTERNAL = 'INTERNAL',
}
