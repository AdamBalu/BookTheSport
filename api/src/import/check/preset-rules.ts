import { matchSportPreset, matchSurface } from '../../catalogue/presets/preset-match'
import { NormalizedValue } from '../format/format.types'
import { CheckCode, CheckProblem } from './codes'

/** The file's word for a sport of its own, which no name overrides. */
const CUSTOM_SPORT = 'custom'

interface PresetRow {
  normalized: Record<string, NormalizedValue>
  problems: CheckProblem[]
}

const hasProblem = (row: PresetRow, column: string): boolean => row.problems.some((found) => found.column === column)

const warn = (row: PresetRow, code: CheckCode, column: string, args?: Readonly<Record<string, string>>): void => {
  row.problems.push({ code, column, severity: 'warning', ...(args ? { args } : {}) })
}

const readSport = (row: PresetRow): void => {
  const { normalized } = row
  const { sport, name } = normalized
  if (sport === CUSTOM_SPORT) return
  if (typeof sport === 'string') {
    normalized._sport_preset = sport
    return
  }
  if (typeof name !== 'string') return
  const match = matchSportPreset(name)
  if (match.kind === 'preset') {
    normalized._sport_preset = match.preset
    warn(row, 'SPORT_MATCHED', 'name', { preset: match.preset })
  } else if (match.kind === 'doubtful') {
    warn(row, 'SPORT_DOUBTFUL', 'name', { suggestion: match.suggestion })
  } else {
    warn(row, 'SPORT_KEPT_CUSTOM', 'name')
  }
}

/**
 * Sport presets design §11.2. It writes internal keys, which `checksumOf` skips: they are ours, not the source's, so a richer
 * alias table never makes an old row read as changed. A contradiction is `CONFIG_RULES`' to refuse.
 */
export const activityPresetRules = (row: PresetRow): void => {
  if (!hasProblem(row, 'sport')) readSport(row)
  if (row.normalized.racket === true && row.normalized._sport_preset === undefined) {
    row.normalized._custom_racket = true
  }
}

export const resourcePresetRules = (row: PresetRow): void => {
  const { normalized } = row
  const { surface, surface_name: surfaceName } = normalized
  if (typeof surface === 'string') {
    const match = matchSurface(surface)
    normalized._surface = match.surface
    if (match.name !== null) {
      normalized._surface_name = match.name
      warn(row, 'SURFACE_KEPT_CUSTOM', 'surface')
    } else if (!match.exact) {
      warn(row, 'SURFACE_MATCHED', 'surface', { surface: match.surface })
    }
  }
  if (typeof surfaceName === 'string') normalized._surface_name = surfaceName
}
