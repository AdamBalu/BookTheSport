import { Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'

export type StoredTokens = {
  accessToken: string
  refreshToken?: string
  idToken?: string
  /** Epoch milliseconds. */
  expiresAt: number
}

const KEY = 'auth.tokens'

// The ONLY file that knows where tokens live. Native: expo-secure-store (never AsyncStorage/MMKV).
// Web (RN-Web verification surface only, where SecureStore has no implementation): module-scoped memory, lost on
// reload — never upgrade it to localStorage/sessionStorage, never add a third storage path.
let webMemory: string | null = null

const read = (): Promise<string | null> =>
  Platform.OS === 'web' ? Promise.resolve(webMemory) : SecureStore.getItemAsync(KEY)

const write = async (value: string | null): Promise<void> => {
  if (Platform.OS === 'web') {
    webMemory = value
    return
  }
  if (value === null) await SecureStore.deleteItemAsync(KEY)
  else await SecureStore.setItemAsync(KEY, value)
}

export const saveTokens = (tokens: StoredTokens) => write(JSON.stringify(tokens))

export const loadTokens = async (): Promise<StoredTokens | null> => {
  const raw = await read()
  return raw === null ? null : (JSON.parse(raw) as StoredTokens)
}

export const clearTokens = () => write(null)
