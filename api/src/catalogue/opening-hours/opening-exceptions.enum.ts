/** The kinds of a date exception (design §2.5); mirrors the Prisma enum `OpeningExceptionKind`. */
export enum OpeningExceptionKindEnum {
  PUBLIC_HOLIDAY = 'public_holiday',
  CLOSED_DAY = 'closed_day',
  CHANGED_HOURS = 'changed_hours',
}
