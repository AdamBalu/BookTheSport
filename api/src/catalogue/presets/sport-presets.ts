import { SportPreset } from '../../../generated/prisma'

/** RES-9: a sport preset on the wire; mirrors the Prisma enum `SportPreset`, in its order. */
export enum SportPresetEnum {
  SQUASH = 'squash',
  BADMINTON = 'badminton',
  TENNIS = 'tennis',
  PADEL = 'padel',
  TABLE_TENNIS = 'table_tennis',
  PICKLEBALL = 'pickleball',
  VOLLEYBALL = 'volleyball',
  BEACH_VOLLEYBALL = 'beach_volleyball',
  NOHEJBAL = 'nohejbal',
  BASKETBALL = 'basketball',
  FOOTBALL = 'football',
  FLOORBALL = 'floorball',
  HANDBALL = 'handball',
  BOWLING = 'bowling',
  BILLIARDS = 'billiards',
  CLIMBING = 'climbing',
  FITNESS = 'fitness',
  GROUP_CLASS = 'group_class',
  SWIMMING = 'swimming',
  ICE_SKATING = 'ice_skating',
  SAUNA = 'sauna',
  WELLNESS = 'wellness',
  MASSAGE = 'massage',
  KIDS_CLUB = 'kids_club',
}

/** The one truth of a preset's racket mark, never copied to a row. Paddles count: it means "a game the rally suits". */
export const SPORT_PRESETS: Readonly<Record<SportPreset, { racket: boolean }>> = {
  [SportPreset.squash]: { racket: true },
  [SportPreset.badminton]: { racket: true },
  [SportPreset.tennis]: { racket: true },
  [SportPreset.padel]: { racket: true },
  [SportPreset.table_tennis]: { racket: true },
  [SportPreset.pickleball]: { racket: true },
  [SportPreset.volleyball]: { racket: false },
  [SportPreset.beach_volleyball]: { racket: false },
  [SportPreset.nohejbal]: { racket: false },
  [SportPreset.basketball]: { racket: false },
  [SportPreset.football]: { racket: false },
  [SportPreset.floorball]: { racket: false },
  [SportPreset.handball]: { racket: false },
  [SportPreset.bowling]: { racket: false },
  [SportPreset.billiards]: { racket: false },
  [SportPreset.climbing]: { racket: false },
  [SportPreset.fitness]: { racket: false },
  [SportPreset.group_class]: { racket: false },
  [SportPreset.swimming]: { racket: false },
  [SportPreset.ice_skating]: { racket: false },
  [SportPreset.sauna]: { racket: false },
  [SportPreset.wellness]: { racket: false },
  [SportPreset.massage]: { racket: false },
  [SportPreset.kids_club]: { racket: false },
}

export const RACKET_PRESETS: readonly SportPreset[] = Object.values(SportPreset).filter(
  (preset) => SPORT_PRESETS[preset].racket,
)

/** A preset's mark comes from the list; only a custom sport (no preset) reads the admin's `customRacket`. */
export const isRacketSport = (activity: { sportPreset: SportPreset | null; customRacket: boolean }): boolean =>
  activity.sportPreset === null ? activity.customRacket : SPORT_PRESETS[activity.sportPreset].racket
