import { courtSurfaceLabel } from './surfaceLabel'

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
