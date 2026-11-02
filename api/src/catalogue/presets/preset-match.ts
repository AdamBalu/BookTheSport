import { CourtSurface, SportPreset } from '../../../generated/prisma'

/** Sport presets design §7: what an old free-text name says. The result never changes the name. */
export type SportMatch =
  { kind: 'preset'; preset: SportPreset } | { kind: 'doubtful'; suggestion: SportPreset } | { kind: 'custom' }

/** Mirrored by the backfill migration's SQL translate(), which stays as it stood there: exactly these 40 characters. */
const ACCENTED = 'áäčďéěíĺľňóôŕřšťúůýžÁÄČĎÉĚÍĹĽŇÓÔŔŘŠŤÚŮÝŽ'
const PLAIN = 'aacdeeillnoorrstuuyzAACDEEILLNOORRSTUUYZ'
const TRANSLATION = new Map(Array.from(ACCENTED, (accented, i) => [accented, PLAIN.charAt(i)]))

const QUALIFIERS =
  /\b(kurt|kurty|kurtu|hala|haly|halu|hale|venku|venkovni|vnitrni|kryty|kryta|na|pro|deti|detsky|detska|detske|junior|juniori|clenove|trenink|treninky|pronajem|rezervace|antuka|koberec|beton|court|courts|indoor|outdoor|hall|[0-9]+)\b/g

/** Only an alias at least this long may be reached by a typo: a shorter one is too near to unrelated words. */
const MIN_TYPO_ALIAS_LENGTH = 5

/** Lower-case words of `a-z0-9`, single-spaced. */
const plainWords = (text: string): string =>
  text
    .replace(/\P{ASCII}/gu, (char) => TRANSLATION.get(char) ?? char)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/** Sport presets design §6: "SKVOŠ", "Kurt na squash" and "Squash 2" read alike, and "Kurt 1" reads as nothing. */
export const sportNameKey = (name: string): string =>
  plainWords(name).replace(QUALIFIERS, ' ').replace(/\s+/g, ' ').trim()

/** Design §7.2. Each is already its own key; none is under two presets. The backfill froze its own copy. */
export const SPORT_ALIASES: Readonly<Record<SportPreset, readonly string[]>> = {
  [SportPreset.squash]: ['squash', 'skvos', 'squas', 'squosh', 'skvash', 'squashove', 'squashovy'],
  [SportPreset.badminton]: ['badminton', 'badmington', 'badmiton', 'badmintn', 'badmintonove'],
  [SportPreset.tennis]: ['tenis', 'tennis', 'tenisove', 'tenisovy'],
  [SportPreset.padel]: ['padel', 'padl', 'paddle', 'paddel', 'padelove'],
  [SportPreset.table_tennis]: ['stolni tenis', 'stolni tennis', 'table tennis', 'ping pong', 'pingpong'],
  [SportPreset.pickleball]: ['pickleball', 'pikleball', 'piklbal', 'pickle ball'],
  [SportPreset.volleyball]: ['volejbal', 'volleyball', 'odbijena'],
  [SportPreset.beach_volleyball]: ['beach volejbal', 'beachvolejbal', 'beach volleyball', 'plazovy volejbal', 'beach'],
  [SportPreset.nohejbal]: ['nohejbal', 'nohec'],
  [SportPreset.basketball]: ['basketbal', 'basketball', 'kosikova'],
  [SportPreset.football]: ['fotbal', 'football', 'kopana', 'mala kopana', 'futsal', 'minifotbal'],
  [SportPreset.floorball]: ['florbal', 'floorball'],
  [SportPreset.handball]: ['hazena', 'handball'],
  [SportPreset.bowling]: ['bowling', 'bouling'],
  [SportPreset.billiards]: ['kulecnik', 'billiard', 'biliard', 'billiards'],
  [SportPreset.climbing]: ['lezeni', 'climbing', 'boulder', 'bouldering', 'lezecka stena', 'horolezecka stena'],
  [SportPreset.fitness]: ['fitness', 'fitko', 'posilovna', 'gym', 'fitcentrum'],
  [SportPreset.group_class]: [
    'skupinove lekce',
    'lekce',
    'aerobik',
    'aerobic',
    'spinning',
    'joga',
    'yoga',
    'pilates',
    'zumba',
    'group classes',
  ],
  [SportPreset.swimming]: ['plavani', 'bazen', 'swimming', 'pool'],
  [SportPreset.ice_skating]: ['brusleni', 'ice skating', 'klusiste', 'kluziste'],
  [SportPreset.sauna]: ['sauna', 'sauny', 'saunovani'],
  [SportPreset.wellness]: ['wellness', 'welness', 'virivka', 'whirlpool'],
  [SportPreset.massage]: ['masaz', 'masaze', 'massage'],
  [SportPreset.kids_club]: ['koutek', 'herna', 'kids club', 'kids'],
}

const SPORT_ALIAS_ROWS = (Object.entries(SPORT_ALIASES) as [SportPreset, readonly string[]][])
  .flatMap(([preset, aliases]) => aliases.map((alias) => ({ alias, preset })))
  .sort((a, b) => b.alias.length - a.alias.length)

/** Design §7.2's surface aliases, in `plainWords` form: the enum key `artificial_grass` is read before them. */
const SURFACE_ALIASES: Readonly<Record<CourtSurface, readonly string[]>> = {
  [CourtSurface.clay]: ['clay', 'antuka'],
  [CourtSurface.carpet]: ['carpet', 'koberec'],
  [CourtSurface.concrete]: ['concrete', 'beton'],
  [CourtSurface.hard]: ['hard', 'tvrdy', 'tvrdy povrch', 'akryl', 'acrylic'],
  [CourtSurface.artificial_grass]: ['artificial grass', 'umela trava', 'umely travnik', 'turf'],
  [CourtSurface.wood]: ['wood', 'drevo', 'parkety', 'palubky', 'parquet'],
  [CourtSurface.sand]: ['sand', 'pisek'],
  [CourtSurface.other]: ['other', 'jiny', 'jine', 'ostatni'],
}

const SURFACE_BY_ALIAS = new Map(
  (Object.entries(SURFACE_ALIASES) as [CourtSurface, readonly string[]][]).flatMap(([surface, aliases]) =>
    aliases.map((alias) => [alias, surface] as const),
  ),
)

const withinOneEdit = (a: string, b: string): boolean => {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a]
  let i = 0
  while (i < shorter.length && shorter[i] === longer[i]) i++
  const skip = shorter.length === longer.length ? 1 : 0
  return shorter.slice(i + skip) === longer.slice(i + 1)
}

/** The presets whose aliases stand as whole words in the key, longest first, so "stolni tenis" is never also "tenis". */
const presetsInKey = (key: string): Set<SportPreset> => {
  let rest = ` ${key} `
  const found = new Set<SportPreset>()
  for (const { alias, preset } of SPORT_ALIAS_ROWS) {
    const word = ` ${alias} `
    if (rest.includes(word)) {
      found.add(preset)
      rest = rest.replaceAll(word, '  ')
    }
  }
  return found
}

export const matchSportPreset = (name: string): SportMatch => {
  const key = sportNameKey(name)
  if (key === '') return { kind: 'custom' }

  const exact = SPORT_ALIAS_ROWS.find(({ alias }) => alias === key)
  if (exact) return { kind: 'preset', preset: exact.preset }

  const contained = presetsInKey(key)
  const candidates =
    contained.size > 0
      ? contained
      : new Set(
          SPORT_ALIAS_ROWS.filter(
            ({ alias }) => alias.length >= MIN_TYPO_ALIAS_LENGTH && withinOneEdit(alias, key),
          ).map(({ preset }) => preset),
        )

  const [suggestion, another] = candidates
  return suggestion !== undefined && another === undefined ? { kind: 'doubtful', suggestion } : { kind: 'custom' }
}

/** Import only: an enum key is `exact`; an alias lands on its surface; anything else is `other`, named as written. */
export const matchSurface = (text: string): { surface: CourtSurface; name: string | null; exact: boolean } => {
  const written = text.trim()
  if ((Object.values(CourtSurface) as string[]).includes(written)) {
    return { surface: written as CourtSurface, name: null, exact: true }
  }
  const surface = SURFACE_BY_ALIAS.get(plainWords(written))
  if (surface) return { surface, name: null, exact: false }
  return { surface: CourtSurface.other, name: written === '' ? null : written, exact: false }
}
