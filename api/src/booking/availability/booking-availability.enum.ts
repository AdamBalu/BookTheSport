/** A day for the picker (customer-booking design §2.9): the date chips, the month dots, the home cards. */
export enum DayStateEnum {
  FREE = 'free',
  SOLD_OUT = 'sold_out',
  CLOSED = 'closed',
  PAST = 'past',
  BEYOND_HORIZON = 'beyond_horizon',
}

/** A stretch of the calendar timeline (BKG-17); `closed` is drawn as booked. */
export enum RunKindEnum {
  FREE = 'free',
  BOOKED = 'booked',
  PAST = 'past',
  CLOSED = 'closed',
}

/** A chip of the time slots grid (BKG-14): free, the faint outline, or an invisible placeholder. */
export enum ChipStateEnum {
  FREE = 'free',
  TAKEN = 'taken',
  NONE = 'none',
}

/** RES-8: a court's surface; mirrors the Prisma enum `CourtSurface` (catalogue's `CourtSurfaceEnum` on the wire). */
export enum BookingSurfaceEnum {
  CLAY = 'clay',
  CARPET = 'carpet',
  CONCRETE = 'concrete',
  HARD = 'hard',
  ARTIFICIAL_GRASS = 'artificial_grass',
  WOOD = 'wood',
  SAND = 'sand',
  OTHER = 'other',
}

/** BKG-14: how a customer picks a time; mirrors the Prisma enum `BookingPickMode`. */
export enum PickModeEnum {
  CALENDAR = 'calendar',
  TIME_SLOTS = 'time_slots',
}

/** BKG-16 (architect's call 6): the part of a day a watch covers; mirrors the Prisma enum `WatchPart`. */
export enum WatchPartEnum {
  ALL_DAY = 'all_day',
  AFTERNOON = 'afternoon',
  EVENING = 'evening',
}

/**
 * A line of a booking's price (pricing design §6.4); T5 writes the fee kinds on a cancellation or a no-show, an import
 * the source's amount as one line (data migration design §7.3).
 */
export enum BookingLineKindEnum {
  COURT_TIME = 'court_time',
  SURCHARGE = 'surcharge',
  ADD_ON = 'add_on',
  IMPORTED = 'imported',
  DISCOUNT = 'discount',
  CANCELLATION_FEE = 'cancellation_fee',
  NO_SHOW_FEE = 'no_show_fee',
}

/** How the rest of a booking is paid after its tenders (design §7.2). */
export enum RemainderMethodEnum {
  /** Credit covers all of it (credit design §2.4); `drawMinor` says how much. */
  CREDIT = 'credit',
  PAY_LATER = 'pay_later',
  GATEWAY = 'gateway',
  /** A pass or a voucher left nothing (passes design §4.1). */
  NONE = 'none',
}
