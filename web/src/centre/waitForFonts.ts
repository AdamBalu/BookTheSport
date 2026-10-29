import { CZECH_SLOVAK_LETTERS, FONT_PAIRS } from 'src/app/fontPairs'

import type { FontPair } from 'src/api/model'

const HEADING_WEIGHT = 700
const BODY_WEIGHT = 400
// The sample makes the browser fetch the latin-ext subset as well as latin.
const SAMPLE = `Aa${CZECH_SLOVAK_LETTERS}`

// A failed, slow or impossible load never blocks the first render: the timeout falls back to font-display: swap.
export const waitForFonts = async (pair: FontPair, timeoutMs = 1200): Promise<void> => {
  const { heading, body } = FONT_PAIRS[pair]
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs)
  })
  // Inside then(), so a browser without document.fonts (or a load that throws) rejects instead of throwing here.
  const loaded = Promise.resolve()
    .then(() =>
      Promise.all([
        document.fonts.load(`${String(HEADING_WEIGHT)} 1em ${heading}`, SAMPLE),
        document.fonts.load(`${String(BODY_WEIGHT)} 1em ${body}`, SAMPLE),
      ]),
    )
    .then(
      () => undefined,
      () => undefined,
    )
  await Promise.race([loaded, timeout])
  clearTimeout(timer)
}
