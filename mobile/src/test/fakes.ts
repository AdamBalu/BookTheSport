import { createElement, useSyncExternalStore } from 'react'
import { View } from 'react-native'

// In-memory fakes for the native modules the app touches, installed with jest.mock in setup.ts. The `mock` prefix is
// what lets the hoisted jest.mock factories reference them.

/** The literal the scenario handlers in mocks/ match. */
export const TEST_API_URL = 'http://localhost/api'

export const mockExpoConstants = {
  __esModule: true,
  default: {
    expoConfig: {
      extra: {
        API_URL: TEST_API_URL,
        OIDC_AUTHORITY: 'http://localhost/auth/realms/test',
        OIDC_CLIENT_ID: 'mobile',
      },
    },
  },
}

// @expo/vector-icons/MaterialCommunityIcons — the real one loads its font through expo-font, which has no Jest asset.
export const mockIcon = {
  __esModule: true,
  default: ({ name }: { name: string }) => createElement(View, { testID: `icon.${name}` }),
}

// expo-secure-store
const secureItems = new Map<string, string>()
export const mockSecureStore = {
  __esModule: true,
  getItemAsync: (key: string) => Promise.resolve(secureItems.get(key) ?? null),
  setItemAsync: (key: string, value: string) => {
    secureItems.set(key, value)
    return Promise.resolve()
  },
  deleteItemAsync: (key: string) => {
    secureItems.delete(key)
    return Promise.resolve()
  },
}

// react-native-mmkv (v4 API)
const mmkvStores = new Map<string, Map<string, string>>()
export const mockMmkv = {
  __esModule: true,
  createMMKV: ({ id = 'mmkv.default' }: { id?: string } = {}) => {
    const items = mmkvStores.get(id) ?? new Map<string, string>()
    mmkvStores.set(id, items)
    return {
      getString: (key: string) => items.get(key),
      set: (key: string, value: string) => items.set(key, value),
      remove: (key: string) => items.delete(key),
      contains: (key: string) => items.has(key),
      clearAll: () => {
        items.clear()
      },
    }
  },
}

// @react-native-community/netinfo
type NetState = { isConnected: boolean; isInternetReachable: boolean }
let netState: NetState = { isConnected: true, isInternetReachable: true }
const netListeners = new Set<(state: NetState) => void>()
const addEventListener = (listener: (state: NetState) => void) => {
  netListeners.add(listener)
  listener(netState)
  return () => {
    netListeners.delete(listener)
  }
}
const subscribe = (onChange: () => void) => addEventListener(onChange)
export const mockNetInfo = {
  __esModule: true,
  default: { addEventListener, fetch: () => Promise.resolve(netState) },
  addEventListener,
  useNetInfo: () => useSyncExternalStore(subscribe, () => netState),
}

/** Flips the fake connectivity and notifies every NetInfo listener. */
export const setOnline = (online: boolean) => {
  netState = { isConnected: online, isInternetReachable: online }
  netListeners.forEach((listener) => {
    listener(netState)
  })
}

/** Between tests (after RNTL's unmount): back to online without notifying, so no update lands outside act(). */
export const resetFakes = () => {
  secureItems.clear()
  mmkvStores.forEach((items) => {
    items.clear()
  })
  netState = { isConnected: true, isInternetReachable: true }
}
