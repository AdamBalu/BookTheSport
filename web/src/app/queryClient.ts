import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'

import { flagTwoFactorRequired } from 'src/auth/twoFactor'
import { reloadOnModuleOff } from 'src/centre/reloadOnModuleOff'

const onError = (error: unknown) => {
  // A 403 TWO_FACTOR_REQUIRED anywhere switches the staff screens to the re-sign-in view (design §8).
  flagTwoFactorRequired(error)
  reloadOnModuleOff(error)
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
  defaultOptions: { queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false } },
})
