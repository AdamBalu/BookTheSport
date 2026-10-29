import { useEffect } from 'react'
import NetInfo from '@react-native-community/netinfo'
import { useQueryClient } from '@tanstack/react-query'

import { isOnline } from './network'
import { replayOutbox } from './outbox'

/** Replays the outbox at mount and on every reconnect. Mounted once, in the root providers. */
export const useOutboxSync = () => {
  const queryClient = useQueryClient()
  useEffect(
    () =>
      NetInfo.addEventListener((state) => {
        if (isOnline(state)) void replayOutbox(queryClient)
      }),
    [queryClient],
  )
}
