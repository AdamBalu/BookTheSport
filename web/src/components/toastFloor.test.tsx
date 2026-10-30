import { render } from '@testing-library/react'

import { TOAST_FLOOR, toastFloor } from './toastFloor'

const floorVar = () => document.documentElement.style.getPropertyValue(TOAST_FLOOR)

const rect = (top: number, height: number) => ({ top, height }) as DOMRect

describe('toastFloor', () => {
  it('lifts toasts above the highest visible floor and drops the lift once it is gone', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.floor === 'footer') return rect(window.innerHeight - 80, 80)
      if (this.dataset.floor === 'tabs') return rect(window.innerHeight - 76, 76)
      return rect(0, 0)
    })

    const { unmount } = render(
      <>
        <div ref={toastFloor} data-floor="tabs" />
        <div ref={toastFloor} data-floor="footer" />
        <div ref={toastFloor} data-floor="hidden" />
      </>,
    )
    expect(floorVar()).toBe('80px')

    unmount()
    expect(floorVar()).toBe('')
  })
})
