import { Link, MemoryRouter, Route, Routes } from 'react-router'
import { fireEvent, render, screen } from '@testing-library/react'

import { motion, reducedMotionQuery } from 'src/app/motion'
import { screenOf } from 'src/app/routes'

import { ShellOutlet } from './ShellOutlet'

const shell = (
  <MemoryRouter initialEntries={['/credit']}>
    <Routes>
      <Route element={<ShellOutlet />}>
        <Route
          path="/credit"
          element={
            <main>
              <h1>Wallet</h1>
              <Link to="/credit/passes">Passes</Link>
              <Link to="/bookings">Bookings</Link>
            </main>
          }
        />
        <Route
          path="/credit/passes"
          element={
            <main>
              <h1>Passes tab</h1>
              <Link to="/bookings">Bookings</Link>
            </main>
          }
        />
        <Route
          path="/bookings"
          element={
            <main>
              <h1>My bookings</h1>
              <p>A list</p>
            </main>
          }
        />
      </Route>
    </Routes>
  </MemoryRouter>
)

describe('the shell entrance', () => {
  const animate = vi.fn(() => ({ cancel: vi.fn() }))

  beforeEach(() => {
    animate.mockClear()
    vi.spyOn(HTMLElement.prototype, 'animate').mockImplementation(animate as never)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('plays once on arriving at a screen, a settle with its blocks a step apart, leaving nothing behind', () => {
    render(shell)

    const options = animate.mock.calls.map((call) => (call as unknown[])[1] as KeyframeAnimationOptions)
    expect(options.length).toBeGreaterThan(0)
    expect(options.map(({ delay }) => delay)).toEqual(options.map((_, step) => step * motion.pageStagger))
    for (const { duration, fill } of options) {
      expect(duration).toBe(motion.pageEnter)
      expect(fill).toBe('backwards')
    }
  })

  it('plays no entrance on a tab by route, and plays again on another screen', () => {
    render(shell)
    animate.mockClear()

    fireEvent.click(screen.getByRole('link', { name: 'Passes' }))
    expect(screen.getByRole('heading', { name: 'Passes tab' })).toBeInTheDocument()
    expect(animate).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('link', { name: 'Bookings' }))
    expect(screen.getByRole('heading', { name: 'My bookings' })).toBeInTheDocument()
    expect(animate).toHaveBeenCalled()
  })

  it('plays nothing with reduced motion', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) => ({ matches: query === reducedMotionQuery, media: query }) as MediaQueryList,
    )
    render(shell)

    expect(animate).not.toHaveBeenCalled()
  })

  it.each([
    ['/book', '/book/squash'],
    ['/admin/products/passes', '/admin/products/credit'],
    ['/credit', '/credit/passes'],
    ['/admin/look', '/admin/look/details'],
  ])('counts %s and %s as one screen', (one, other) => {
    expect(screenOf(one)).toBe(screenOf(other))
  })

  it.each([
    ['/book/squash', '/book/checkout'],
    ['/bookings', '/bookings/1'],
    ['/customers', '/customers/1'],
  ])('counts %s and %s as two screens', (one, other) => {
    expect(screenOf(one)).not.toBe(screenOf(other))
  })
})
