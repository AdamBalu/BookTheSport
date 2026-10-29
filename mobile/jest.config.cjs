module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['./src/test/setup.ts'],
  // MSW's dependencies ship .mjs only; jest-expo's transform covers .js/.ts(x) alone. Same Babel preset as jest-expo.
  transform: { '\\.mjs$': ['babel-jest', { presets: [require.resolve('expo/internal/babel-preset')] }] },
  // jest-expo's pattern plus the ESM-only packages MSW and the generated faker mocks load.
  transformIgnorePatterns: [
    '/node_modules/(?!(.pnpm|react-native|@react-native|@react-native-community|expo|@expo|@expo-google-fonts|react-navigation|@react-navigation|@sentry/react-native|native-base|standard-navigation|rettime|until-async|@open-draft|@faker-js))',
    '/node_modules/react-native-reanimated/plugin/',
    '/node_modules/@react-native/babel-preset/',
  ],
}
