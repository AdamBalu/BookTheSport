import { ThemeProvider } from '@mui/material'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'

import { createAppTheme } from 'src/app/theme'
import { mockAuth } from 'src/test/auth.mock'

import { useAuthActions } from './useAuthActions'

import type { ReactNode } from 'react'

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    <ThemeProvider theme={createAppTheme(null)}>{children}</ThemeProvider>
  </QueryClientProvider>
)

const MODE_STORAGE_KEY = 'mui-mode'

describe('useAuthActions', () => {
  afterEach(() => {
    localStorage.removeItem(MODE_STORAGE_KEY)
  })

  it.each(['light', 'dark', 'system'])('sends the chosen mode %s on every way to the sign-in pages', async (mode) => {
    localStorage.setItem(MODE_STORAGE_KEY, mode)
    const auth = mockAuth(false)
    const { result } = renderHook(useAuthActions, { wrapper })
    const expected = { extraQueryParams: { bts_color_mode: mode } }

    await waitFor(async () => {
      await result.current.signIn('/a')
      expect(auth.signinRedirect).toHaveBeenLastCalledWith(
        expect.objectContaining({ ...expected, state: { returnTo: '/a' } }),
      )
    })
    await result.current.signUp()
    expect(auth.signinRedirect).toHaveBeenLastCalledWith(expect.objectContaining({ ...expected, prompt: 'create' }))
    await result.current.reauthenticate()
    expect(auth.signinRedirect).toHaveBeenLastCalledWith(expect.objectContaining({ ...expected, prompt: 'login' }))
  })

  it('leaves the stored mode alone', async () => {
    localStorage.setItem(MODE_STORAGE_KEY, 'dark')
    mockAuth(false)
    const { result } = renderHook(useAuthActions, { wrapper })

    await result.current.signIn()

    expect(localStorage.getItem(MODE_STORAGE_KEY)).toBe('dark')
  })
})
