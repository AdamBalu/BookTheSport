import { createMMKV } from 'react-native-mmkv'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'

import type { PersistQueryClientOptions } from '@tanstack/react-query-persist-client'

const storage = createMMKV({ id: 'query-cache' })

const queryPersister = createAsyncStoragePersister({
  storage: {
    getItem: (k) => storage.getString(k) ?? null,
    setItem: (k, v) => {
      storage.set(k, v)
    },
    removeItem: (k) => {
      storage.remove(k)
    },
  },
})

const CACHE_BUSTER = 'v1' // bump on breaking DTO/shape changes — field devices drop the stale cache instead of hydrating incompatible data

// Persistence is versioned and selective: only successful queries that opt in with meta: { persist: true }.
export const persistOptions: Omit<PersistQueryClientOptions, 'queryClient'> = {
  persister: queryPersister,
  maxAge: 24 * 60 * 60 * 1000,
  buster: CACHE_BUSTER,
  dehydrateOptions: {
    shouldDehydrateQuery: (q) => q.state.status === 'success' && q.meta?.persist === true,
  },
}
