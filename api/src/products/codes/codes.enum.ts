/** What a code in the shared field turned out to be (passes design §7). */
export enum CodeKindEnum {
  DISCOUNT = 'discount',
  VOUCHER = 'voucher',
}

/** Why a code can't be used now (passes design §2.6, §7). Wrong and unknown read the same: `not_valid`. */
export enum CodeReasonEnum {
  NOT_VALID = 'not_valid',
  EXPIRED = 'expired',
  USED_UP = 'used_up',
  NOT_FOR_ACTIVITY = 'not_for_activity',
  EMPTY = 'empty',
  NOT_READY = 'not_ready',
}
