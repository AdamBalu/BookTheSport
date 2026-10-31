import { defineConfig } from 'eslint/config'
import eslintConfigPrettier from 'eslint-config-prettier'
import prettierPlugin from 'eslint-plugin-prettier'
import js from '@eslint/js'

// The test tooling in the repo root's scripts/ (run from the root by scripts/verify.mjs): no workspace owns those files.
export default defineConfig([
  {
    linterOptions: { reportUnusedDisableDirectives: 'error', reportUnusedInlineConfigs: 'error' },
  },
  js.configs.recommended,
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        AbortSignal: 'readonly',
        Buffer: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        process: 'readonly',
        clearInterval: 'readonly',
        setInterval: 'readonly',
        setTimeout: 'readonly',
        URL: 'readonly',
      },
    },
    plugins: { prettier: prettierPlugin },
    rules: {
      // Outside e2e/, prettier would not find e2e's config: the same options, spelled out.
      'prettier/prettier': [
        'error',
        { semi: false, singleQuote: true, trailingComma: 'all', printWidth: 120, endOfLine: 'auto' },
        { usePrettierrc: false },
      ],
      'prefer-const': 'error',
      'prefer-template': 'error',
      eqeqeq: ['error', 'always'],
    },
  },
  eslintConfigPrettier,
])
