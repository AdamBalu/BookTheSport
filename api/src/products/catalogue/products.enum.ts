/** What a product sells (passes design §2.1); mirrors the Prisma enum `ProductKind`. */
export enum ProductKindEnum {
  PASS = 'pass',
  MEMBERSHIP = 'membership',
  GIFT_VOUCHER = 'gift_voucher',
}

/** Archiving is a product's only end; mirrors the Prisma enum `ProductStatus`. */
export enum ProductStatusEnum {
  ACTIVE = 'active',
  ARCHIVED = 'archived',
}
