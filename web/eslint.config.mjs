import { defineConfig } from 'eslint/config'
import eslintConfigPrettier from 'eslint-config-prettier'
import importXPlugin from 'eslint-plugin-import-x'
import jsxA11yPlugin from 'eslint-plugin-jsx-a11y'
import prettierPlugin from 'eslint-plugin-prettier'
import reactPlugin from 'eslint-plugin-react'
import reactHooksPlugin from 'eslint-plugin-react-hooks'
import reactRefreshPlugin from 'eslint-plugin-react-refresh'
import simpleImportSortPlugin from 'eslint-plugin-simple-import-sort'
import tseslint from 'typescript-eslint'
import js from '@eslint/js'

import prettierConfig from './prettier.config.mjs'

export default defineConfig([
  {
    ignores: ['dist/**/*', 'coverage/**/*', 'node_modules/**/*', 'src/api/**/*'],
  },
  {
    // ESLint 10 reports unused disable directives as a warning by default, and a warning exits 0.
    linterOptions: { reportUnusedDisableDirectives: 'error', reportUnusedInlineConfigs: 'error' },
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.mjs', '**/*.cjs'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: {
      prettier: prettierPlugin,
      'import-x': importXPlugin,
      'simple-import-sort': simpleImportSortPlugin,
      react: reactPlugin,
      'react-hooks': reactHooksPlugin,
      'react-refresh': reactRefreshPlugin,
      'jsx-a11y': jsxA11yPlugin,
    },
    // Explicit: eslint-plugin-react's 'detect' calls context.getFilename(), which ESLint 10 removed. Track the react major.
    settings: { react: { version: '19.2' } },
    rules: {
      ...jsxA11yPlugin.flatConfigs.recommended.rules,
      'prettier/prettier': 'error',
      'no-console': 'error',
      'func-style': ['error', 'expression'],
      'prefer-arrow-callback': 'error',
      'prefer-const': 'error',
      'prefer-template': 'error',
      eqeqeq: ['error', 'always'],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      // With verbatimModuleSyntax, `import { type X } from 'm'` still emits `import 'm'`; all-type imports must be `import type`.
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { ignoreRestSiblings: true, argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      'import-x/first': 'error',
      'import-x/newline-after-import': 'error',
      'import-x/no-duplicates': 'error',
      'simple-import-sort/imports': [
        'error',
        { groups: [['^node:'], ['^react', '^\\w', '^@\\w'], ['^src/'], ['^\\.'], ['^.+\\u0000$']] },
      ],
      'simple-import-sort/exports': 'error',
      'react/function-component-definition': [
        'error',
        { namedComponents: 'arrow-function', unnamedComponents: 'arrow-function' },
      ],
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'react-refresh/only-export-components': ['error', { allowConstantExport: true }],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@mui/material',
              importNames: ['CircularProgress', 'Button'],
              message: 'The app waits with its own loader: src/components/motion/Loader and src/components/Button.',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'XC-19: centre content is always rendered escaped; never inject HTML.',
        },
      ],
    },
  },
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    // Plain JS config files are in no tsconfig; type-aware rules cannot run on them.
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    // The Keycloak theme's static scripts (linted from the repo root by `lint:check`): classic browser scripts.
    files: ['keycloak/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        window: 'readonly',
        document: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
      },
    },
    // Prettier looks for its config beside the linted file; the theme has none of its own.
    rules: { 'prettier/prettier': ['error', prettierConfig] },
  },
  {
    files: ['**/*.cjs'],
    // typescript-eslint's base config sets sourceType: 'module' for every file; restore the CommonJS globals for .cjs.
    languageOptions: { sourceType: 'commonjs' },
  },
  eslintConfigPrettier,
])
