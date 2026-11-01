/** What a sold pass reads as (passes design §7). */
export enum HoldingPassStateEnum {
  USABLE = 'usable',
  /** Before its first day: it covers courts played from that day on; a desk visit waits for it. */
  UPCOMING = 'upcoming',
  EXPIRED = 'expired',
  USED_UP = 'used_up',
  VOID = 'void',
}

/** What a sold membership reads as (passes design §7). */
export enum HoldingMembershipStateEnum {
  ACTIVE = 'active',
  UPCOMING = 'upcoming',
  ENDED = 'ended',
  VOID = 'void',
}

/** What a bought voucher reads as (passes design §7); `preparing` until its code and PDF exist. */
export enum HoldingVoucherStateEnum {
  PREPARING = 'preparing',
  USABLE = 'usable',
  EXPIRED = 'expired',
  USED_UP = 'used_up',
  VOID = 'void',
}

export { ProductKindEnum } from '../catalogue/products.enum'
