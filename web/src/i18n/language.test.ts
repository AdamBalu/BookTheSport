import { resolveLanguage } from './language'

describe('resolveLanguage', () => {
  afterEach(() => {
    window.localStorage.clear()
  })

  it('uses the centre default when the user chose nothing', () => {
    expect(resolveLanguage('cs')).toBe('cs')
    expect(resolveLanguage('en')).toBe('en')
  })

  it('lets a stored choice win over the centre default', () => {
    window.localStorage.setItem('bts-language', 'en')

    expect(resolveLanguage('cs')).toBe('en')
  })

  it('ignores a stored value that is not a supported language', () => {
    window.localStorage.setItem('bts-language', 'de')

    expect(resolveLanguage('cs')).toBe('cs')
  })

  it('falls back to the browser language without a centre', () => {
    vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('cs-CZ')

    expect(resolveLanguage(null)).toBe('cs')
  })
})
