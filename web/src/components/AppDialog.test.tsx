import { screen } from '@testing-library/react'

import { renderWithProviders } from 'src/test/render'
import { mockViewport } from 'src/test/viewport'

import { AppDialog } from './AppDialog'
import { TOAST_FLOOR } from './toastFloor'

const ACTIONS_HEIGHT = 112

const floorVar = () => document.documentElement.style.getPropertyValue(TOAST_FLOOR)

const renderDialog = (sheetOnPhone: boolean) =>
  renderWithProviders(
    <AppDialog
      open
      onClose={vi.fn()}
      title="Deduct an entry"
      onSubmit={vi.fn()}
      submitLabel="Deduct"
      submitting={false}
      sheetOnPhone={sheetOnPhone}
    >
      <p>10 of 10 entries left</p>
    </AppDialog>,
  )

describe('AppDialog', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const actions = this === screen.queryByRole('button', { name: 'Deduct' })?.parentElement
      return (
        actions ? { top: window.innerHeight - ACTIONS_HEIGHT, height: ACTIONS_HEIGHT } : { top: 0, height: 0 }
      ) as DOMRect
    })
  })

  it.each([true, false])('lifts toasts above its actions on a phone (bottom sheet: %s)', (sheetOnPhone) => {
    mockViewport('phone')
    const { unmount } = renderDialog(sheetOnPhone)

    expect(screen.getByRole('dialog', { name: 'Deduct an entry' })).toBeInTheDocument()
    expect(floorVar()).toBe(`${String(ACTIONS_HEIGHT)}px`)

    unmount()
    expect(floorVar()).toBe('')
  })

  it('leaves toasts at the window edge on a desktop', () => {
    mockViewport('desktop')
    renderDialog(true)

    expect(screen.getByRole('dialog', { name: 'Deduct an entry' })).toBeInTheDocument()
    expect(floorVar()).toBe('')
  })
})
