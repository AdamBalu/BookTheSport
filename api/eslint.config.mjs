import { defineConfig } from 'eslint/config'
import eslintConfigPrettier from 'eslint-config-prettier'
import importXPlugin from 'eslint-plugin-import-x'
import prettierPlugin from 'eslint-plugin-prettier'
import simpleImportSortPlugin from 'eslint-plugin-simple-import-sort'
import tseslint from 'typescript-eslint'
import js from '@eslint/js'

export default defineConfig([
  {
    ignores: [
      'dist/**/*',
      'ci/**/*',
      'coverage/**/*',
      'node_modules/**/*',
      'openapi-generator/**/*',
      'src/api/**/*',
      'generated/**/*',
    ],
  },
  {
    // ESLint 10 reports unused disable directives as a warning by default, and a warning exits 0.
    linterOptions: { reportUnusedDisableDirectives: 'error', reportUnusedInlineConfigs: 'error' },
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    files: ['**/*.ts', '**/*.js', '**/*.mjs', '**/*.cjs'],
    languageOptions: {
      // Bound to tsconfig.test.json (not projectService): the base tsconfig covers src/ only, and every file eslint sees must be in the lint project.
      parserOptions: { project: './tsconfig.test.json', tsconfigRootDir: import.meta.dirname },
    },
    plugins: {
      prettier: prettierPlugin,
      'import-x': importXPlugin,
      'simple-import-sort': simpleImportSortPlugin,
    },
    rules: {
      'prettier/prettier': 'error',
      'no-console': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      // Nest modules and providers are empty decorated classes by design.
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }],
      'import-x/first': 'error',
      'import-x/newline-after-import': 'error',
      'import-x/no-duplicates': 'error',
      'simple-import-sort/imports': ['error', { groups: [['^@nestjs', '^\\w', '^@\\w'], ['.']] }],
      'simple-import-sort/exports': 'error',
    },
  },
  {
    files: ['test/**/*.ts'],
    // Load-bearing, not accidental: supertest's `Response.body` and Jest's `expect.any(...)` are `any` by design.
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
    },
  },
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    // Plain JS config files are in no tsconfig; type-aware rules cannot run on them.
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    files: ['**/*.cjs'],
    // typescript-eslint's base config sets sourceType: 'module' for every file; restore the CommonJS globals for .cjs.
    languageOptions: { sourceType: 'commonjs' },
  },
  eslintConfigPrettier,
])
