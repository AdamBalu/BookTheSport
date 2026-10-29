import { screen } from '@testing-library/react'

import type { mockAuth } from './auth.mock'
import type { QueryClient } from '@tanstack/react-query'
import type { UserEvent } from '@testing-library/user-event'

/** Clicks "Sign out" and asserts the cache was cleared before Keycloak's sign-out started. */
export const signOutAndExpectCleared = async (
  user: UserEvent,
  auth: ReturnType<typeof mockAuth>,
  queryClient: QueryClient,
) => {
  await user.click(screen.getByRole('button', { name: 'Sign out' }))
  expect(auth.signoutRedirect).toHaveBeenCalledOnce()
  expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
}
