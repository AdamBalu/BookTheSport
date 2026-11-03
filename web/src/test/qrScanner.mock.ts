import { vi } from 'vitest'

type DetailedResult = { data: string }

type FakeScanner = {
  decode: (data: string) => void
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  destroy: ReturnType<typeof vi.fn>
  setInversionMode: ReturnType<typeof vi.fn>
}

// The qr-scanner boundary of the scanner's specs: every instance the component creates, and whether a camera exists.
export const qrScanner = {
  instances: [] as FakeScanner[],
  startFails: false,
  hasCamera: true,
  reset() {
    this.instances.length = 0
    this.startFails = false
    this.hasCamera = true
  },
  get current() {
    const last = this.instances.at(-1)
    if (!last) throw new Error('no scanner yet')
    return last
  },
}

export class QrScannerFake {
  static hasCamera = () => Promise.resolve(qrScanner.hasCamera)
  decode: (data: string) => void
  start = vi.fn(() => (qrScanner.startFails ? Promise.reject(new Error('Camera not found.')) : Promise.resolve()))
  stop = vi.fn()
  destroy = vi.fn()
  setInversionMode = vi.fn()

  constructor(_video: HTMLVideoElement, onDecode: (result: DetailedResult) => void) {
    this.decode = (data) => {
      onDecode({ data })
    }
    qrScanner.instances.push(this)
  }
}
