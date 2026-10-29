import { oidcConfig, setSignInNavigator } from './oidc'
import { returnPath } from './returnTo'
import { useTwoFactorStore } from './twoFactor.store'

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

  it.each([
    '//evil.test',
    'https://evil.test',
    '/\\evil.test',
    'evil.test',
    '/\t/evil.test',
    '/\n/evil.test',
    '/ /evil.test',
  ])('lands on the start page instead of the foreign target %s (Review Focus 5)', (returnTo) => {
    expect(signInWith({ returnTo })).toHaveBeenCalledWith('/')
  })

  it('clears a previous two-factor demand', () => {
    useTwoFactorStore.getState().require()

    signInWith({ returnTo: '/admin/staff' })

    expect(useTwoFactorStore.getState().required).toBe(false)
  })

  it('lands on the start page without a return target', () => {
    expect(signInWith(undefined)).toHaveBeenCalledWith('/')
    expect(signInWith({ returnTo: 42 })).toHaveBeenCalledWith('/')
  })
})

describe('returnPath', () => {
  it('drops the parameters of a sign-in callback and keeps the rest', () => {
    expect(returnPath('/profile', '?code=a&state=b&session_state=c&iss=d&tab=2')).toBe('/profile?tab=2')
    expect(returnPath('/', '?error=access_denied&error_description=x&state=y')).toBe('/')
  })
})
