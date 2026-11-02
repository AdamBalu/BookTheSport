import { getI18n } from 'react-i18next'
import { http } from 'msw'
import { act, render, screen } from '@testing-library/react'

import { SportIcon } from 'src/components/icons/SportIcon'
import { badminton, bookingHandlers, squash, SQUASH_ID } from 'src/test/mocks/booking.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { ActivityCards } from './ActivityCards'
import { activityTileLayout } from './activityTile.layout'

import type { BookingActivityDto, SportPreset } from 'src/api/model'

describe('ActivityCards', () => {
  it("links each bookable activity to its picker with its courts and today's free count (H1)", async () => {
    server.use(...bookingHandlers({ activities: [squash] }))
    renderWithProviders(<ActivityCards />, { signedIn: false })

    const tile = await screen.findByRole('link', { name: 'Book Squash' })
    expect(tile).toHaveAttribute('href', `/book/${SQUASH_ID}`)
    expect(tile).toHaveAccessibleDescription(/6 courts/u)
    expect(tile).toHaveAccessibleDescription(/2 free today/u)
    expect(screen.getByRole('heading', { level: 2, name: 'Book' })).toBeInTheDocument()
  })

  it('keeps a sold-out and a closed sport as tiles that still open their picker (H10)', async () => {
    server.use(...bookingHandlers({ activities: [badminton, { ...squash, today: { state: 'closed', freeCount: 0 } }] }))
    await act(() => getI18n().changeLanguage('cs'))
    renderWithProviders(<ActivityCards />, { signedIn: false })

    expect(await screen.findByRole('link', { name: 'Rezervovat Badminton' })).toHaveAccessibleDescription(/Dnes plno/u)
    const closed = screen.getByRole('link', { name: 'Rezervovat Squash' })
    expect(closed).toHaveAccessibleDescription(/Dnes zavřeno/u)
    expect(closed).toHaveAttribute('href', `/book/${SQUASH_ID}`)
  })

  it('draws each tile with its own sport, a custom sport generically, whether off or not', async () => {
    const custom = { ...badminton, id: 'custom-sport', name: 'Minigolf', sportPreset: null }
    const closed = {
      ...squash,
      id: 'closed-squash',
      name: 'Squash hala',
      today: { state: 'closed', freeCount: 0 },
    } satisfies BookingActivityDto
    server.use(...bookingHandlers({ activities: [squash, custom, closed] }))
    renderWithProviders(<ActivityCards />, { signedIn: false })

    const drawing = (tile: HTMLElement) => tile.querySelector('svg')?.innerHTML
    const drawn = (preset: SportPreset | null) =>
      render(<SportIcon preset={preset} />).container.querySelector('svg')?.innerHTML
    const squashTile = await screen.findByRole('link', { name: 'Book Squash' })
    const customTile = screen.getByRole('link', { name: 'Book Minigolf' })
    const closedTile = screen.getByRole('link', { name: 'Book Squash hala' })

    expect(drawing(squashTile)).toBe(drawn('squash'))
    expect(drawing(customTile)).toBe(drawn(null))
    expect(drawing(customTile)).not.toBe(drawing(squashTile))
    expect(drawing(closedTile)).toBe(drawing(squashTile))
  })

  it('breathes as tile skeletons while the sports load, then shows nothing when none can be booked online', async () => {
    server.use(http.get('*/booking/activities', () => new Promise<never>(() => undefined)))
    renderWithProviders(<ActivityCards />, { signedIn: false })

    expect(await screen.findByRole('status', { name: 'Loading sports…' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})

describe('activityTileLayout', () => {
  it.each([
    [1, [true], true],
    [2, [false, false], true],
    [3, [false, false, true], false],
    [6, [false, false, false, false, false, false], false],
    [7, [false, false, false, false, false, false, true], false],
  ])('leaves no half row empty with %i sports', (count, wide, roomy) => {
    const tiles = Array.from({ length: count }, (_, index) => activityTileLayout(index, count))

    expect(tiles.map((tile) => tile.wide)).toEqual(wide)
    expect(tiles.every((tile) => tile.roomy === roomy)).toBe(true)
  })
})
