/** A trial signup's provisioning state (trial design §2.3), mirrored by the Prisma enum `TrialStatus`. */
export enum TrialStatusEnum {
  PROVISIONING = 'provisioning',
  READY = 'ready',
  FAILED = 'failed',
}

/** Why provisioning failed, beside the `ErrorCodeEnum` of a known failure: stored as `TrialSignup.failureCode`. */
export enum TrialFailureEnum {
  /** Still provisioning at a boot sweep, older than its deadline: the process doing it died. */
  INTERRUPTED = 'INTERRUPTED',
  /** Any other error of a provisioning step. */
  PROVISIONING_FAILED = 'PROVISIONING_FAILED',
}
