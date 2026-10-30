/** PRC-2: a cell prices one hour or one slot of the activity (`slotMinutes`); mirrors the Prisma enum `PriceUnit`. */
export enum PriceUnitEnum {
  PER_HOUR = 'per_hour',
  PER_SLOT = 'per_slot',
}

/** ADR-0041 draft: a draft is edited, a published list is immutable, an archived one prices nothing. */
export enum PriceListStatusEnum {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  ARCHIVED = 'archived',
}

/** PRC-6: a surcharge per hour of the matched slots or once per booking; mirrors the Prisma enum `ChargeUnit`. */
export enum SurchargeUnitEnum {
  PER_BOOKING = 'per_booking',
  PER_HOUR = 'per_hour',
}

/** RES-8: the surface a list or a surcharge applies to; mirrors the Prisma enum `CourtSurface`. */
export enum SurfaceFilterEnum {
  CLAY = 'clay',
  CARPET = 'carpet',
  CONCRETE = 'concrete',
  HARD = 'hard',
  ARTIFICIAL_GRASS = 'artificial_grass',
  WOOD = 'wood',
  SAND = 'sand',
  OTHER = 'other',
}

/** PRC-9: why a previewed time has no price ("Bez ceny"); mirrors the engine's `UnpricedReason`. */
export enum UnpricedReasonEnum {
  NO_PRICE_LIST = 'no_price_list',
  NO_PRICE_ROW = 'no_price_row',
  NO_PRICE = 'no_price',
}
