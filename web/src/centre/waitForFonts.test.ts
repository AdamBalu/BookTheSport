import { FONT_PAIRS } from 'src/app/fontPairs'

import { waitForFonts } from './waitForFonts'

const stubFonts = (load: (font: string, text: string) => Promise<FontFace[]>) => {
  const spy = vi.fn(load)
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: spy } })
  return spy
}

describe('waitForFonts', () => {
  afterEach(() => {
    vi.useRealTimers()
    Reflect.deleteProperty(document, 'fonts')
  })

  it('loads the heading at 700 and the body at 400 with Czech and Slovak letters', async () => {
    const load = stubFonts(() => Promise.resolve([]))

    await waitForFonts('outfit_inter')

    expect(load).toHaveBeenCalledWith(`700 1em ${FONT_PAIRS.outfit_inter.heading}`, expect.stringContaining('ěščřž'))
    expect(load).toHaveBeenCalledWith(`400 1em ${FONT_PAIRS.outfit_inter.body}`, expect.stringContaining('ľĺŕôä'))
  })

  it('resolves on the timeout when the fonts never arrive', async () => {
    vi.useFakeTimers()
    stubFonts(() => new Promise<FontFace[]>(() => undefined))
    const settled = vi.fn()

    void waitForFonts('manrope', 1200).then(settled)
    await vi.advanceTimersByTimeAsync(1199)
    expect(settled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(settled).toHaveBeenCalled()
  })

  it('resolves when a font fails to load', async () => {
    stubFonts(() => Promise.reject(new Error('network')))

    await expect(waitForFonts('fraunces_inter')).resolves.toBeUndefined()
  })

  it('resolves when the browser has no font loading API or a load throws', async () => {
    Object.defineProperty(document, 'fonts', { configurable: true, value: undefined })
    await expect(waitForFonts('manrope')).resolves.toBeUndefined()

    stubFonts(() => {
      throw new SyntaxError('bad font')
    })
    await expect(waitForFonts('sora_source_sans_3')).resolves.toBeUndefined()
  })
})
