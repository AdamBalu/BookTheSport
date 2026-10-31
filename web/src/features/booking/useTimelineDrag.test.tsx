import { Route, Routes } from 'react-router'
import { fireEvent, screen, waitFor } from '@testing-library/react'

import { BOOK_ACTIVITY_ROUTE } from 'src/app/routes'
import { bookingHandlers, dayOf, priceHandler, SQUASH_ID } from 'src/test/mocks/booking.mock'
import { customerMe, meHandler } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { pickerPath } from 'src/utils/bookingPaths'

import { BookingView } from './BookingView'

const mouse = { pointerType: 'mouse', pointerId: 1 }
const under = vi.fn<(x: number, y: number) => Element | null>()
const release = vi.fn<(pointerId: number) => void>()

const cell = (time: string, court = 2) => screen.getByRole('button', { name: `Free ${time}, Kurt ${String(court)}` })
const grid = () => screen.getByRole('group', { name: 'Free court times' })

const expectChosen = async (target: HTMLElement, chosen = true) => {
  await waitFor(() => {
    expect(target).toHaveAttribute('aria-pressed', String(chosen))
  })
}

const moveTo = (target: HTMLElement) => {
  under.mockReturnValue(target)
  fireEvent.pointerMove(target, { ...mouse, buttons: 1 })
}
// What a real drag sends: Chrome retargets a captured drag's click to the grid, so no cell sees it.
const drag = async (from: HTMLElement, to: HTMLElement) => {
  under.mockReturnValue(from)
  fireEvent.pointerDown(from, { ...mouse, button: 0, buttons: 1 })
  moveTo(to)
  fireEvent.pointerUp(to, mouse)
  fireEvent.click(grid())
  await expectChosen(to)
}
const leftClick = (target: HTMLElement) => {
  fireEvent.pointerDown(target, { ...mouse, button: 0, buttons: 1 })
  fireEvent.pointerUp(target, mouse)
  fireEvent.click(target)
}
const rightClick = (target: HTMLElement) => {
  fireEvent.pointerDown(target, { ...mouse, button: 2, buttons: 2 })
  fireEvent.pointerUp(target, mouse)
  fireEvent.contextMenu(target)
}
const touchTap = (target: HTMLElement) => {
  fireEvent.pointerDown(target, { pointerType: 'touch', pointerId: 2, button: 0 })
  fireEvent.pointerUp(target, { pointerType: 'touch', pointerId: 2 })
  fireEvent.click(target)
}

describe('The calendar: a plain click after any other gesture (owner 2026-10-31)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    server.use(
      ...bookingHandlers({ day: (date) => dayOf(date, { free: { 2: [1080, 1110, 1140], 3: [1080, 1110] } }) }),
      priceHandler(),
      meHandler(() => customerMe),
    )
    HTMLElement.prototype.setPointerCapture = vi.fn()
    HTMLElement.prototype.releasePointerCapture = release
    Object.defineProperty(document, 'elementFromPoint', { value: under, configurable: true })
  })

  const renderCalendar = async () => {
    renderWithProviders(
      <Routes>
        <Route path={BOOK_ACTIVITY_ROUTE} element={<BookingView />} />
      </Routes>,
      { route: pickerPath(SQUASH_ID), signedIn: true },
    )
    return screen.findByRole('button', { name: 'Free 18:00, Kurt 2' })
  }

  it('selects on the first click after a drag and a right-click (the owner sequence)', async () => {
    const early = await renderCalendar()
    await drag(early, cell('19:00'))
    rightClick(early)
    await expectChosen(early, false)
    leftClick(cell('18:30'))
    await expectChosen(cell('18:30'))
  })

  it('selects on the first click after a drag', async () => {
    const early = await renderCalendar()
    await drag(early, cell('18:30'))
    leftClick(cell('18:00', 3))
    await expectChosen(cell('18:00', 3))
  })

  it('selects after a click and a right-click, and after two right-clicks', async () => {
    const early = await renderCalendar()
    leftClick(early)
    await expectChosen(early)
    rightClick(early)
    await expectChosen(early, false)
    rightClick(early)
    rightClick(cell('18:00', 3))
    leftClick(early)
    await expectChosen(early)
  })

  it('selects with Enter after a drag', async () => {
    const early = await renderCalendar()
    await drag(early, cell('18:30'))
    fireEvent.keyDown(cell('18:00', 3), { key: 'Enter' })
    fireEvent.click(cell('18:00', 3))
    await expectChosen(cell('18:00', 3))
  })

  it('selects with a touch tap after a drag and a long-press', async () => {
    const early = await renderCalendar()
    await drag(early, cell('18:30'))
    fireEvent.contextMenu(early)
    await expectChosen(early, false)
    touchTap(cell('18:00', 3))
    await expectChosen(cell('18:00', 3))
  })

  it('still ignores the click of a drag that a browser sends to the cell itself', async () => {
    const early = await renderCalendar()
    under.mockReturnValue(early)
    fireEvent.pointerDown(early, { ...mouse, button: 0, buttons: 1 })
    moveTo(cell('19:00'))
    fireEvent.pointerUp(cell('19:00'), mouse)
    await expectChosen(cell('19:00'))
    fireEvent.click(cell('19:00'))
    await expectChosen(cell('18:30'))
    expect(cell('19:00')).toHaveAttribute('aria-pressed', 'true')
  })

  it('drops a drag whose release never reached the grid, then a click selects', async () => {
    const early = await renderCalendar()
    under.mockReturnValue(early)
    fireEvent.pointerDown(early, { ...mouse, button: 0, buttons: 1 })
    moveTo(cell('18:30'))
    await expectChosen(cell('18:30'))
    fireEvent.pointerMove(cell('19:00'), { ...mouse, buttons: 0 })
    expect(release).toHaveBeenCalledWith(1)
    await expectChosen(cell('18:30'), false)
    leftClick(cell('19:00'))
    await expectChosen(cell('19:00'))
    expect(cell('18:30')).toHaveAttribute('aria-pressed', 'false')
  })

  it('selects nothing from a cancelled drag', async () => {
    const early = await renderCalendar()
    fireEvent.pointerDown(early, { ...mouse, button: 0, buttons: 1 })
    moveTo(cell('18:30'))
    fireEvent.pointerCancel(cell('18:30'), mouse)
    await expectChosen(cell('18:30'), false)
    expect(screen.queryByRole('region', { name: 'Your booking' })).not.toBeInTheDocument()
  })

  it('never brings a finished preview back when the blocks from before the drag return', async () => {
    const early = await renderCalendar()
    await drag(early, cell('18:30'))
    fireEvent.keyDown(early, { key: 'Enter' })
    fireEvent.click(early)
    await expectChosen(early, false)
    expect(cell('18:30')).toHaveAttribute('aria-pressed', 'false')
  })
})
