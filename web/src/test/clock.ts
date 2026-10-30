// Freezes `Date` (only) at `iso` for every test of the suite; timers and user-event keep running for real.
export const freezeDate = (iso: string) => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(iso))
  })

  afterEach(() => {
    vi.useRealTimers()
  })
}
