/** PRC-3: a group's one way in (pricing design §2.1); mirrors the Prisma enum `GroupJoinRule`. */
export enum GroupJoinRuleEnum {
  AUTOMATIC = 'automatic',
  MANUAL = 'manual',
  DESK_VERIFIED = 'desk_verified',
  MEMBERSHIP = 'membership',
}

/** XC-26: the rule a new membership's `validUntil` is copied from; mirrors the Prisma enum `GroupValidityKind`. */
export enum GroupValidityKindEnum {
  PERMANENT = 'permanent',
  UNTIL_DATE = 'until_date',
  YEARLY = 'yearly',
  MONTHS = 'months',
  DOCUMENT = 'document',
}
