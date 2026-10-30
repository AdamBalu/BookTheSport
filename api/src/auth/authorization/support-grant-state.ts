// XC-20 (customers design §2.11): a support grant's state is derived from its timestamps, never stored. Pure, so the
// centre admin's screen, the platform console and the access check derive it one way.

/** A request nobody approved or declined lapses after 24 h. */
export const SUPPORT_REQUEST_TTL_MS = 24 * 3_600_000

/** The centre admin approves for one of these (architect's call 20; the CHECK caps it at 72 h). */
export const SUPPORT_GRANT_HOURS = [24, 48, 72] as const
export type SupportGrantHours = (typeof SUPPORT_GRANT_HOURS)[number]

export enum SupportGrantStateEnum {
  PENDING = 'pending',
  ACTIVE = 'active',
  EXPIRED = 'expired',
  DECLINED = 'declined',
  REVOKED = 'revoked',
}

export interface SupportGrantTimes {
  createdAt: Date
  approvedAt: Date | null
  validUntil: Date | null
  declinedAt: Date | null
  revokedAt: Date | null
}

/** Revoked and declined win; an approved grant is active until `validUntil`; an open request until its 24 h lapse. */
export function supportGrantState(grant: SupportGrantTimes, now: Date): SupportGrantStateEnum {
  if (grant.revokedAt !== null) return SupportGrantStateEnum.REVOKED
  if (grant.declinedAt !== null) return SupportGrantStateEnum.DECLINED
  if (grant.approvedAt !== null) {
    return grant.validUntil !== null && grant.validUntil > now
      ? SupportGrantStateEnum.ACTIVE
      : SupportGrantStateEnum.EXPIRED
  }
  return now.getTime() - grant.createdAt.getTime() < SUPPORT_REQUEST_TTL_MS
    ? SupportGrantStateEnum.PENDING
    : SupportGrantStateEnum.EXPIRED
}
