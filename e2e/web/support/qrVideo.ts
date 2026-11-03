import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import QRCode from 'qrcode'

// A .y4m clip of one QR code for Chromium's fake camera (--use-file-for-fake-video-capture): a grey Y plane with the code
// in the middle, U and V at 128. Chromium loops the clip, so the code stays in front of the camera as long as the page
// wants it, as a code held up at the desk does. `inverted` draws it light on dark, as a phone in dark mode may show it.
const WIDTH = 640
const HEIGHT = 480
// Inside the scanner's own scan region, the middle two thirds of the picture's short side.
const SIDE = 250
const WHITE = 235
const BLACK = 16
const NEUTRAL = 128
const FRAMES = 3

export const qrClip = (text: string, inverted = false) => {
  const { size, data } = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules
  const cell = Math.floor(SIDE / size)
  const left = Math.floor((WIDTH - cell * size) / 2)
  const top = Math.floor((HEIGHT - cell * size) / 2)
  const [paper, ink] = inverted ? [BLACK, WHITE] : [WHITE, BLACK]
  const luma = Buffer.alloc(WIDTH * HEIGHT, paper)
  data.forEach((dark, index) => {
    if (!dark) return
    const x0 = left + (index % size) * cell
    const y0 = top + Math.floor(index / size) * cell
    for (let y = y0; y < y0 + cell; y += 1) luma.fill(ink, y * WIDTH + x0, y * WIDTH + x0 + cell)
  })
  const chroma = Buffer.alloc((WIDTH * HEIGHT) / 2, NEUTRAL)
  const frame = Buffer.concat([Buffer.from('FRAME\n'), luma, chroma])
  const header = Buffer.from(`YUV4MPEG2 W${String(WIDTH)} H${String(HEIGHT)} F10:1 Ip A1:1 C420\n`)
  const file = join(mkdtempSync(join(tmpdir(), 'bts-qr-')), 'qr.y4m')
  writeFileSync(file, Buffer.concat([header, ...Array.from({ length: FRAMES }, () => frame)]))
  return file
}
