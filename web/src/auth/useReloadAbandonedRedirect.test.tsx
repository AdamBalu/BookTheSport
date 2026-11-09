import { act, renderHook } from '@testing-library/react'

import { useReloadAbandonedRedirect } from './useReloadAbandonedRedirect'

const auth = vi.hoisted(() => ({ activeNavigator: undefined as string | undefined }))
vi.mock('react-oidc-context', () => ({ useAuth: () => auth }))

const pageShow = (persisted: boolean) => {
  act(() => {
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted }))
  })
}

describe('useReloadAbandonedRedirect', () => {
  const reload = vi.fn()
  beforeEach(() => {
    reload.mockReset()
    vi.stubGlobal('location', { reload })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reloads a page restored from the back-forward cache while it was leaving for sign-in', () => {
    auth.activeNavigator = 'signinRedirect'
    renderHook(() => {
      useReloadAbandonedRedirect()
    })

    pageShow(true)

    expect(reload).toHaveBeenCalledOnce()
  })

  it('leaves a restored page alone when no sign-in was under way', () => {
    auth.activeNavigator = undefined
    renderHook(() => {
      useReloadAbandonedRedirect()
    })

    pageShow(true)

    expect(reload).not.toHaveBeenCalled()
  })

  it('leaves a page that loaded normally alone', () => {
    auth.activeNavigator = 'signinRedirect'
    renderHook(() => {
      useReloadAbandonedRedirect()
    })

    pageShow(false)

    expect(reload).not.toHaveBeenCalled()
  })
})
