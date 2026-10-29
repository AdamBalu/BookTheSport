import { mockExpoConstants, mockIcon, mockMmkv, mockNetInfo, mockSecureStore, resetFakes } from './fakes'
import { server } from './server'

import 'src/i18n/i18n'

// RNTL 14 registers its Jest matchers itself — no jest-native, no extend-expect import.
jest.mock('expo-constants', () => mockExpoConstants)
jest.mock('expo-secure-store', () => mockSecureStore)
jest.mock('react-native-mmkv', () => mockMmkv)
jest.mock('@react-native-community/netinfo', () => mockNetInfo)
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => mockIcon)

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' })
})
afterEach(() => {
  server.resetHandlers()
  resetFakes()
})
afterAll(() => {
  server.close()
})
