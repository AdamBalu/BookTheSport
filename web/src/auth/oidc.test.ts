import { oidcConfig, setSignInNavigator } from './oidc'

import type { User } from 'oidc-client-ts'

const signInWith = (state: unknown) => {
  const navigate = vi.fn()
  setSignInNavigator(navigate)
  void oidcConfig.onSigninCallback?.({ state } as User)
  return navigate
}

describe('oidcConfig.onSigninCallback', () => {
  it('returns to the page the sign-in started from', () => {
    expect(signInWith({ returnTo: '/profile?tab=1' })).toHaveBeenCalledWith('/profile?tab=1')
  })

  it.each(['//evil.test', 'https://evil.test', '/\\evil.test', 'evil.test'])(
    'lands on the start page instead of the foreign target %s (Review Focus 5)',
    (returnTo) => {
      expect(signInWith({ returnTo })).toHaveBeenCalledWith('/')
    },
  )

  it('lands on the start page without a return target', () => {
    expect(signInWith(undefined)).toHaveBeenCalledWith('/')
    expect(signInWith({ returnTo: 42 })).toHaveBeenCalledWith('/')
  })
})
