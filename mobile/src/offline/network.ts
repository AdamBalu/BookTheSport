import NetInfo, { type NetInfoState, useNetInfo } from '@react-native-community/netinfo'
import { onlineManager } from '@tanstack/react-query'

// isInternetReachable is null while unknown — treat unknown as reachable, a definite false as offline.
export const isOnline = (state: Pick<NetInfoState, 'isConnected' | 'isInternetReachable'>) =>
  state.isConnected === true && state.isInternetReachable !== false

/** TanStack Query follows NetInfo (offlineFirst queries pause/resume on it). Called once at boot. */
export const bindOnlineManager = () => {
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((state) => {
      setOnline(isOnline(state))
    }),
  )
}

export const useIsOnline = () => isOnline(useNetInfo())
