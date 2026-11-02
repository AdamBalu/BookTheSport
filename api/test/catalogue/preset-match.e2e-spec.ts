import { CourtSurface, SportPreset } from '../../generated/prisma'
import {
  matchSportPreset,
  matchSurface,
  SPORT_ALIASES,
  SportMatch,
  sportNameKey,
} from '../../src/catalogue/presets/preset-match'
import {
  isRacketSport,
  RACKET_PRESETS,
  SPORT_PRESETS,
  SportPresetEnum,
} from '../../src/catalogue/presets/sport-presets'

/** Sport presets design §3, §4.2, §7: the pure list and the matcher that the backfill and the import both follow. */
describe('Sport presets and matching (sport-presets)', () => {
  describe('sportNameKey', () => {
    it.each([
      ['SKVOŠ', 'skvos'],
      ['Kurt na squash', 'squash'],
      ['Tenis – hala 2', 'tenis'],
      ['Kurt 1', ''],
      ['Stolní  Tenis', 'stolni tenis'],
      ['stolní  Tenis', 'stolni tenis'],
      ['Hala', ''],
      ['   ', ''],
      ['ÁÄČĎÉĚÍĹĽŇÓÔŔŘŠŤÚŮÝŽ', 'aacdeeillnoorrstuuyz'],
      ['áäčďéěíĺľňóôŕřšťúůýž', 'aacdeeillnoorrstuuyz'],
      ['Squash 2', 'squash'],
      ['5v5', '5v5'],
    ])('%j reads as %j', (name, key) => {
      expect(sportNameKey(name)).toBe(key)
    })
  })

  describe('matchSportPreset', () => {
    it.each<[string, SportMatch]>([
      ['Squash', { kind: 'preset', preset: SportPreset.squash }],
      ['Skvoš', { kind: 'preset', preset: SportPreset.squash }],
      ['SKVOŠ', { kind: 'preset', preset: SportPreset.squash }],
      ['Kurt na squash', { kind: 'preset', preset: SportPreset.squash }],
      ['Stolní tenis', { kind: 'preset', preset: SportPreset.table_tennis }],
      ['stolní  Tenis', { kind: 'preset', preset: SportPreset.table_tennis }],
      ['Sauna', { kind: 'preset', preset: SportPreset.sauna }],
      ['Kluziště', { kind: 'preset', preset: SportPreset.ice_skating }],
      ['Dětský koutek', { kind: 'preset', preset: SportPreset.kids_club }],
      ['Volejbal juniorky', { kind: 'doubtful', suggestion: SportPreset.volleyball }],
      ['Stolní tenis turnaj', { kind: 'doubtful', suggestion: SportPreset.table_tennis }],
      ['Beach volejbal liga', { kind: 'doubtful', suggestion: SportPreset.beach_volleyball }],
      ['Bedminton', { kind: 'doubtful', suggestion: SportPreset.badminton }],
      ['Beach tenis', { kind: 'custom' }],
      ['Tenis a squash', { kind: 'custom' }],
      ['Stolní tenis a tenis', { kind: 'custom' }],
      ['Kurt 1', { kind: 'custom' }],
      ['Hala', { kind: 'custom' }],
      ['   ', { kind: 'custom' }],
      ['Minigolf', { kind: 'custom' }],
    ])('%j gives %j', (name, match) => {
      expect(matchSportPreset(name)).toEqual(match)
    })

    it('never guesses by edit distance from an alias shorter than 5 characters', () => {
      expect(matchSportPreset('gum')).toEqual({ kind: 'custom' })
      expect(matchSportPreset('kid')).toEqual({ kind: 'custom' })
    })
  })

  describe('SPORT_ALIASES', () => {
    const pairs = Object.entries(SPORT_ALIASES).flatMap(([preset, aliases]) =>
      aliases.map((alias) => [alias, preset] as const),
    )

    it.each(pairs)('%j is already its own key and matches %s', (alias, preset) => {
      expect(sportNameKey(alias)).toBe(alias)
      expect(matchSportPreset(alias)).toEqual({ kind: 'preset', preset })
    })

    it('holds no alias under two presets', () => {
      const aliases = pairs.map(([alias]) => alias)
      expect(new Set(aliases).size).toBe(aliases.length)
    })

    it('covers every preset', () => {
      expect(Object.keys(SPORT_ALIASES)).toEqual(Object.values(SportPreset))
    })
  })

  describe('SPORT_PRESETS', () => {
    it('lists exactly the generated enum, as does SportPresetEnum', () => {
      expect(Object.keys(SPORT_PRESETS)).toEqual(Object.values(SportPreset))
      expect(Object.values(SportPresetEnum)).toEqual(Object.values(SportPreset))
    })

    it('marks exactly the six racket sports', () => {
      expect(RACKET_PRESETS).toEqual([
        SportPreset.squash,
        SportPreset.badminton,
        SportPreset.tennis,
        SportPreset.padel,
        SportPreset.table_tennis,
        SportPreset.pickleball,
      ])
    })
  })

  describe('isRacketSport', () => {
    it.each([
      [SportPreset.tennis, false, true],
      [SportPreset.bowling, false, false],
      [null, true, true],
      [null, false, false],
    ])('preset %s, customRacket %s gives %s', (sportPreset, customRacket, racket) => {
      expect(isRacketSport({ sportPreset, customRacket })).toBe(racket)
    })
  })

  describe('matchSurface', () => {
    it.each([
      ['antuka', { surface: CourtSurface.clay, name: null, exact: false }],
      ['clay', { surface: CourtSurface.clay, name: null, exact: true }],
      ['Antuka', { surface: CourtSurface.clay, name: null, exact: false }],
      ['Umělá tráva', { surface: CourtSurface.artificial_grass, name: null, exact: false }],
      ['artificial_grass', { surface: CourtSurface.artificial_grass, name: null, exact: true }],
      ['artificial grass', { surface: CourtSurface.artificial_grass, name: null, exact: false }],
      ['Dřevo', { surface: CourtSurface.wood, name: null, exact: false }],
      ['other', { surface: CourtSurface.other, name: null, exact: true }],
      ['Jiný', { surface: CourtSurface.other, name: null, exact: false }],
      ['Tartan', { surface: CourtSurface.other, name: 'Tartan', exact: false }],
      ['  Syntetická dráha ', { surface: CourtSurface.other, name: 'Syntetická dráha', exact: false }],
      ['   ', { surface: CourtSurface.other, name: null, exact: false }],
    ])('%j gives %j', (text, match) => {
      expect(matchSurface(text)).toEqual(match)
    })

    it('reads every enum key as itself', () => {
      for (const surface of Object.values(CourtSurface)) {
        expect(matchSurface(surface)).toEqual({ surface, name: null, exact: true })
      }
    })
  })
})
