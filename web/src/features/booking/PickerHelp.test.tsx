import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { renderWithProviders } from 'src/test/render'

import { PickerHelp } from './PickerHelp'

const useTouch = () => {
  const base = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) =>
    Object.assign(base(query), { matches: query.includes('pointer: coarse') }),
  )
}

const openHelp = async () => {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'How to choose a time' }))
  return { user, dialog: await screen.findByRole('dialog') }
}

const linesOf = (dialog: HTMLElement) =>
  within(dialog)
    .getAllByRole('listitem')
    .map((item) => item.textContent)

describe('the picker help', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('stays closed until asked, and closes on Esc', async () => {
    renderWithProviders(<PickerHelp mode="calendar" mapped switchable lengths />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    const { user } = await openHelp()
    expect(screen.getByRole('button', { name: 'How to choose a time', hidden: true })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('closes on a click outside', async () => {
    renderWithProviders(<PickerHelp mode="calendar" mapped switchable lengths />)
    const { user } = await openHelp()
    const backdrop = document.querySelector('.MuiBackdrop-root')
    if (!backdrop) throw new Error('no backdrop')
    await user.click(backdrop)
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('lists the calendar under a mouse', async () => {
    renderWithProviders(<PickerHelp mode="calendar" mapped switchable lengths />)
    const { dialog } = await openHelp()
    expect(linesOf(dialog)).toEqual([
      'Click a free time: starts a selection on that court.',
      'Another click on the same court: makes the selection longer or shorter.',
      'A click on the start of a selection, or a right click on it: removes it.',
      'Dragging along a court: selects the whole stretch.',
      'A click on another court: adds another selection, at another time too.',
      'Court map: highlights the courts you choose in the calendar.',
      'Tab and arrows: move through the free times, Enter selects.',
      'The days at the top and Other date: change the day.',
      'A selection is for one day: on another day it starts again.',
      'Calendar and Times: change the view.',
    ])
  })

  it('has no drag, right click or keys for a finger', async () => {
    useTouch()
    renderWithProviders(<PickerHelp mode="calendar" mapped switchable lengths />)
    const { dialog } = await openHelp()
    expect(linesOf(dialog)).toEqual([
      'Tap a free time: starts a selection on that court.',
      'Another tap on the same court: makes the selection longer or shorter.',
      'A tap on the start of a selection: removes it.',
      'A tap on another court: adds another selection, at another time too.',
      'Court map: highlights the courts you choose in the calendar.',
      'The days at the top and Other date: change the day.',
      'A selection is for one day: on another day it starts again.',
      'Calendar and Times: change the view.',
    ])
  })

  it('lists the times under a mouse', async () => {
    renderWithProviders(<PickerHelp mode="time_slots" mapped switchable lengths />)
    const { dialog } = await openHelp()
    expect(linesOf(dialog)).toEqual([
      'Click a time: shows its free courts.',
      'Click a court: selects it, another click removes it.',
      'A click on another court: adds it to the selection, at another time too.',
      'A click on another time of the same court: moves the selection there.',
      'Length: shows the times for that length.',
      'Court map: shows the courts you choose right in the rows.',
      'Tab and Enter: open a time and select a court, Esc closes the time.',
      'The days at the top and Other date: change the day.',
      'A selection is for one day: on another day it starts again.',
      'Calendar and Times: change the view.',
    ])
  })

  it('leaves out what a one-court, one-mode, one-length activity does not have', async () => {
    useTouch()
    renderWithProviders(<PickerHelp mode="time_slots" mapped={false} switchable={false} lengths={false} />)
    const { dialog } = await openHelp()
    expect(linesOf(dialog)).toEqual([
      'Tap a court: selects it, another tap removes it.',
      'A tap on another time of the same court: moves the selection there.',
      'The days at the top and Other date: change the day.',
      'A selection is for one day: on another day it starts again.',
    ])
  })
})
