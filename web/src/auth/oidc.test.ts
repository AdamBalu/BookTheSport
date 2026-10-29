import { START_ROUTE } from 'src/app/routes'

import { oidcConfig, setSignInNavigator } from './oidc'
import { isSignInCallback, returnPath } from './returnTo'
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
    expect(signInWith({ returnTo })).toHaveBeenCalledWith(START_ROUTE)
  })

  it('clears a previous two-factor demand', () => {
    useTwoFactorStore.getState().require()

    signInWith({ returnTo: '/admin/staff' })

    expect(useTwoFactorStore.getState().required).toBe(false)
  })

  it('lands on the start page without a return target', () => {
    expect(signInWith(undefined)).toHaveBeenCalledWith(START_ROUTE)
    expect(signInWith({ returnTo: 42 })).toHaveBeenCalledWith(START_ROUTE)
  })
})

describe('returnPath', () => {
  it('drops the parameters of a sign-in callback and keeps the rest', () => {
    expect(returnPath('/profile', '?code=a&state=b&session_state=c&iss=d&tab=2')).toBe('/profile?tab=2')
    expect(returnPath('/', '?error=access_denied&error_description=x&state=y')).toBe('/')
  })
})

describe('isSignInCallback', () => {
  it('recognises a code or an error answer with its state, in the query or the fragment', () => {
    expect(isSignInCallback('?code=a&state=b', '')).toBe(true)
    expect(isSignInCallback('?error=access_denied&state=b', '')).toBe(true)
    expect(isSignInCallback('', '#code=a&state=b')).toBe(true)
  })

  it('leaves an ordinary visit alone', () => {
    expect(isSignInCallback('', '')).toBe(false)
    expect(isSignInCallback('?code=a', '')).toBe(false)
    expect(isSignInCallback('?state=b&tab=1', '#top')).toBe(false)
  })
})
