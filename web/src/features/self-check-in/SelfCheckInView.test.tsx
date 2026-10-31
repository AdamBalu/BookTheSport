import { HttpResponse } from 'msw'
import { act, screen, waitFor } from '@testing-library/react'

import { failure } from 'src/test/mocks/respond'
import {
  answered,
  janaCheckedIn,
  KIOSK_QR,
  KIOSK_TOKEN,
  OTHER_QR,
  selfCheckInHandler,
  THIRD_QR,
} from 'src/test/mocks/selfCheckIn.mock'
import { qrScanner } from 'src/test/qrScanner.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { readKioskToken, saveKioskToken } from 'src/utils/kioskToken'

import { SelfCheckInView } from './SelfCheckInView'

vi.mock('qr-scanner', async () => {
  const { QrScannerFake } = await import('src/test/qrScanner.mock')
  return { default: QrScannerFake }
})

const SCAN_TITLE = 'Scan the QR code from the e-mail or the app'

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' })
  document.dispatchEvent(new Event('visibilitychange'))
}

const renderKiosk = async (answer: () => Response | Promise<Response>, options = {}) => {
  saveKioskToken(KIOSK_TOKEN)
  const scan = selfCheckInHandler(answer)
  server.use(scan.handler)
  const view = renderWithProviders(<SelfCheckInView />, { route: '/self-check-in', ...options })
  await waitFor(() => {
    expect(qrScanner.instances).toHaveLength(1)
  })
  await screen.findByRole('heading', { name: SCAN_TITLE })
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  return { ...view, requests: scan.requests }
}

const decode = (code = KIOSK_QR) => {
  act(() => {
    qrScanner.current.decode(code)
  })
}

const seconds = async (count: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(count * 1000)
  })
}

describe('SelfCheckInView', () => {
  beforeEach(() => {
    qrScanner.reset()
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
  })

  afterEach(() => {
    vi.useRealTimers()
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  })

  it('shows the unpaired view without a token, with no camera and a way to the staff sign-in', () => {
    renderWithProviders(<SelfCheckInView />, { route: '/self-check-in', signedIn: false })

    expect(screen.getByRole('heading', { name: 'This tablet is not paired.' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Staff sign-in' })).toHaveAttribute('href', '/check-in')
    expect(qrScanner.instances).toHaveLength(0)
  })

  it('welcomes the customer with the first name, the courts and the time', async () => {
    await renderKiosk(answered({ ...janaCheckedIn, resourceNames: ['Kurt 1', 'Kurt 2'] }))
    expect(screen.getByText('Sportcentrum Jih')).toBeInTheDocument()

    decode()

    expect(await screen.findByRole('heading', { name: 'Welcome!' })).toBeInTheDocument()
    expect(screen.getByText('Jana')).toBeInTheDocument()
    expect(screen.getByText('Badminton · Kurt 1, Kurt 2 · 18:00–19:00')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveStyle({ backgroundColor: 'var(--mui-palette-successTint)' })
  })

  it('sends the kiosk token and never the bearer, even with someone signed in on the device', async () => {
    const { requests } = await renderKiosk(answered(janaCheckedIn), { signedIn: true })

    decode()

    await screen.findByRole('heading', { name: 'Welcome!' })
    expect(requests).toEqual([{ qr: KIOSK_QR, kioskToken: KIOSK_TOKEN, authorization: null }])
  })

  it('says a repeat scan is already checked in, and shows who', async () => {
    await renderKiosk(answered({ ...janaCheckedIn, outcome: 'already_checked_in' }))

    decode()

    expect(await screen.findByRole('heading', { name: 'Check-in is already done' })).toBeInTheDocument()
    expect(screen.getByText('Badminton · Kurt 1 · 18:00–19:00')).toBeInTheDocument()
  })

  it('counts down from 6 s, ignores codes meanwhile, then scans again with the same camera', async () => {
    const { requests } = await renderKiosk(answered(janaCheckedIn))

    decode()
    await screen.findByText('Next scan in 6 s')
    expect(screen.queryByRole('heading', { name: SCAN_TITLE })).not.toBeInTheDocument()
    await seconds(1)
    expect(screen.getByText('Next scan in 5 s')).toBeInTheDocument()

    decode(OTHER_QR)
    await seconds(4)
    expect(screen.getByText('Next scan in 1 s')).toBeInTheDocument()
    expect(requests).toHaveLength(1)

    await seconds(1)
    expect(screen.getByRole('heading', { name: SCAN_TITLE })).toBeInTheDocument()
    expect(screen.queryByText(/Next scan/)).not.toBeInTheDocument()
    expect(qrScanner.instances).toHaveLength(1)

    decode(OTHER_QR)
    await vi.waitFor(() => {
      expect(requests).toHaveLength(2)
    })
  })

  it('reads a time in the centre zone for too early, and takes ended and completed alike', async () => {
    const answers = [
      failure(409, 'CHECK_IN_NOT_ALLOWED', ['too_early', '2026-10-31T16:00:00.000Z']),
      failure(409, 'CHECK_IN_NOT_ALLOWED', ['ended']),
      failure(409, 'CHECK_IN_NOT_ALLOWED', ['completed']),
    ]
    await renderKiosk(() => answers.shift() ?? HttpResponse.error())

    decode()
    expect(await screen.findByRole('heading', { name: 'Check-in opens at 17:00' })).toBeInTheDocument()
    expect(screen.getByText('One hour before the booking starts.')).toBeInTheDocument()
    await seconds(6)

    decode(OTHER_QR)
    expect(await screen.findByRole('heading', { name: 'The booking has ended' })).toBeInTheDocument()
    await seconds(6)

    decode(THIRD_QR)
    expect(await screen.findByRole('heading', { name: 'The booking has ended' })).toBeInTheDocument()
  })

  it.each([
    ['needs the desk', () => failure(409, 'SELF_CHECK_IN_NEEDS_DESK')],
    ['cancelled, no-show and the like', () => failure(409, 'CHECK_IN_NOT_ALLOWED', ['not_active'])],
  ])('sends the customer to the desk and names nothing: %s', async (_, answer) => {
    await renderKiosk(answer)

    decode()

    expect(await screen.findByRole('heading', { name: 'Please stop by the reception' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveStyle({ backgroundColor: 'var(--mui-palette-warningTint)' })
  })

  it('does not know a code the api cannot find', async () => {
    await renderKiosk(() => failure(404, 'NOT_FOUND'))

    decode()

    expect(await screen.findByRole('heading', { name: 'We do not know this code' })).toBeInTheDocument()
    expect(screen.getByText('Next scan in 6 s')).toBeInTheDocument()
  })

  it('takes any other QR for an unknown code, without a request', async () => {
    const { requests } = await renderKiosk(answered(janaCheckedIn))

    decode('https://example.com/not-ours')

    expect(await screen.findByRole('heading', { name: 'We do not know this code' })).toBeInTheDocument()
    expect(requests).toEqual([])
  })

  it.each([
    ['a lost network', () => HttpResponse.error()],
    ['a 500', () => failure(500, 'INTERNAL')],
    ['a booking that kept changing', () => failure(409, 'BOOKING_CHANGED')],
  ])('keeps the token through %s and returns to scanning', async (_, answer) => {
    await renderKiosk(answer)

    decode()

    expect(await screen.findByRole('heading', { name: 'The connection failed' })).toBeInTheDocument()
    expect(readKioskToken()).toBe(KIOSK_TOKEN)
    await seconds(6)
    expect(screen.getByRole('heading', { name: SCAN_TITLE })).toBeInTheDocument()
    expect(readKioskToken()).toBe(KIOSK_TOKEN)
  })

  it('clears the token on a 401, shows the unpaired view and releases the camera', async () => {
    const { requests } = await renderKiosk(() => failure(401, 'UNAUTHORIZED'))
    const camera = qrScanner.current

    decode()

    expect(await screen.findByRole('heading', { name: 'This tablet is not paired.' })).toBeInTheDocument()
    expect(readKioskToken()).toBeNull()
    expect(camera.destroy).toHaveBeenCalledOnce()
    expect(requests).toHaveLength(1)
  })

  it('stays paired when self check-in is off, reads on, and goes back to the scanner by itself', async () => {
    const answers = [failure(409, 'SELF_CHECK_IN_OFF'), HttpResponse.json(janaCheckedIn)]
    await renderKiosk(() => answers.shift() ?? HttpResponse.error())

    decode()

    expect(await screen.findByRole('heading', { name: 'Self check-in is turned off for now' })).toBeInTheDocument()
    expect(screen.getByText('Please stop by the reception.')).toBeInTheDocument()
    expect(screen.queryByText(/Next scan/)).not.toBeInTheDocument()
    expect(readKioskToken()).toBe(KIOSK_TOKEN)

    decode(OTHER_QR)
    expect(await screen.findByRole('heading', { name: 'Welcome!' })).toBeInTheDocument()
  })

  it('returns from "off" to the scanner after a minute', async () => {
    await renderKiosk(() => failure(409, 'SELF_CHECK_IN_OFF'))
    decode()
    await screen.findByRole('heading', { name: 'Self check-in is turned off for now' })

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    decode(OTHER_QR)
    await screen.findByRole('heading', { name: 'Self check-in is turned off for now' })
    await seconds(60)
    expect(await screen.findByRole('heading', { name: SCAN_TITLE })).toBeInTheDocument()
  })

  it('asks for the reception when the camera is refused', async () => {
    saveKioskToken(KIOSK_TOKEN)
    qrScanner.startFails = true
    renderWithProviders(<SelfCheckInView />, { route: '/self-check-in' })

    expect(await screen.findByRole('heading', { name: 'The camera is not working' })).toBeInTheDocument()
    expect(screen.getByText('Please call the reception')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: SCAN_TITLE })).not.toBeInTheDocument()
  })

  it('releases the camera on leaving and while the tab is hidden', async () => {
    const { unmount } = await renderKiosk(answered(janaCheckedIn))
    const camera = qrScanner.current
    expect(camera.start).toHaveBeenCalledOnce()

    setHidden(true)
    expect(camera.stop).toHaveBeenCalledOnce()
    setHidden(false)
    expect(camera.start).toHaveBeenCalledTimes(2)

    unmount()
    expect(camera.stop).toHaveBeenCalledTimes(2)
    expect(camera.destroy).toHaveBeenCalledOnce()
  })
})
