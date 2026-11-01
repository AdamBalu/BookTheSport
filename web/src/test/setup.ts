import { configure } from '@testing-library/react'

import { initI18n } from 'src/i18n/i18n'

import { server } from './server'

import '@testing-library/jest-dom/vitest'

// A slow CI answer shows the skeleton first, and it stays its minimum (LoadSwap) before the content can be found.
configure({ asyncUtilTimeout: 3000 })

// The global react-i18next instance for suites that render without a provider; English matches their copy.
const i18n = initI18n('en')

// API_URL is the literal the scenario handlers in mocks/ match.
Object.assign(window, {
  __ENV__: {
    API_URL: 'http://localhost/api',
    OIDC_AUTHORITY: 'http://localhost/auth/realms/test',
    OIDC_CLIENT_ID: 'web',
    PLATFORM_HOST: 'platform.bookthesport.test',
  },
})

// MUI needs both; jsdom has neither.
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }),
})
class ResizeObserverStub {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}
globalThis.ResizeObserver = ResizeObserverStub
// jsdom has no Web Animations (the time rows' reveal in the booking picker).
HTMLElement.prototype.animate = () => ({ cancel: vi.fn() }) as unknown as Animation
// jsdom has no pointer capture (the DayRangePicker's drag captures the pointer on its first square).
HTMLElement.prototype.setPointerCapture = () => undefined

vi.mock('react-oidc-context', async () => {
  const { useMockAuth } = await import('./auth.mock')
  return { useAuth: useMockAuth }
})

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' })
})
afterEach(() => {
  server.resetHandlers()
  window.localStorage.clear()
  window.history.replaceState(null, '')
  void i18n.changeLanguage('en')
})
afterAll(() => {
  server.close()
})
