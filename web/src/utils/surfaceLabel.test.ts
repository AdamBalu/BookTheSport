import { courtSurfaceLabel, showsCourtSurfaces } from './surfaceLabel'

import type { TFunction } from 'i18next'

const t = ((key: string) => (key === 'catalogue.surface.other' ? 'jiný' : 'antuka')) as unknown as TFunction

describe('courtSurfaceLabel', () => {
  it('reads the name as typed', () => {
    expect(courtSurfaceLabel({ surface: 'other', surfaceName: 'tartan' }, t, 'cs')).toBe('tartan')
  })

  it('reads the capitalised label with no name', () => {
    expect(courtSurfaceLabel({ surface: 'other', surfaceName: null }, t, 'cs')).toBe('Jiný')
    expect(courtSurfaceLabel({ surface: 'clay', surfaceName: null }, t, 'cs')).toBe('Antuka')
  })
})

describe('showsCourtSurfaces', () => {
  const clay = { surface: 'clay' as const, surfaceName: null }
  const other = (surfaceName: string | null) => ({ surface: 'other' as const, surfaceName })
  const shows = (...courts: Parameters<typeof showsCourtSurfaces>[0]) => showsCourtSurfaces(courts, t, 'cs')

  it('shows a name the courts share, and two names under one enum value', () => {
    expect(shows(other('tartan'), other('tartan'))).toBe(true)
    expect(shows(other('tartan'), other('linoleum'))).toBe(true)
  })

  it('shows unnamed surfaces only when they tell courts apart', () => {
    expect(shows(clay, other(null))).toBe(true)
    expect(shows(clay, clay)).toBe(false)
    expect(shows(other(null), other(null))).toBe(false)
  })

  it('does not count a court that states no surface as a difference', () => {
    expect(shows(clay, { surface: null, surfaceName: null })).toBe(false)
  })
})
