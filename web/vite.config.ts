import { existsSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { loadEnv, searchForWorkspaceRoot } from 'vite'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

const DEFAULT_API_PROXY_TARGET = 'http://localhost:8080'
// The dev-only testing-guide panel imports docs/testing-guide.md raw; a file entry never matches its `?raw` id.
const DOCS = fileURLToPath(new URL('../docs', import.meta.url))
// A worktree's node_modules can be a link to another checkout's: fonts are served from where it really lives.
const NODE_MODULES = fileURLToPath(new URL('./node_modules', import.meta.url))
const MODULES_DIR = existsSync(NODE_MODULES) ? realpathSync(NODE_MODULES) : NODE_MODULES

export default defineConfig(({ mode }) => {
  const { API_PROXY_TARGET, VITE_CACHE_DIR } = loadEnv(mode, '.', '')
  // Same origin for every centre host (ADR-0009): the api resolves the centre from the Host header, so keep it.
  const server = {
    allowedHosts: ['.localhost'],
    proxy: {
      '^/api(/|$)': {
        // An empty API_PROXY_TARGET counts as unset.
        target: API_PROXY_TARGET === undefined || API_PROXY_TARGET === '' ? DEFAULT_API_PROXY_TARGET : API_PROXY_TARGET,
        changeOrigin: false,
        rewrite: (path: string) => path.replace(/^\/api(?=\/|$)/, ''),
      },
    },
  }
  return {
    plugins: [react()],
    // scripts/test-stack.mjs: one cache per stack, never inside a node_modules shared between worktrees.
    ...(VITE_CACHE_DIR ? { cacheDir: VITE_CACHE_DIR } : {}),
    resolve: { tsconfigPaths: true },
    server: { ...server, fs: { allow: [searchForWorkspaceRoot(process.cwd()), DOCS, MODULES_DIR] } },
    preview: server,
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: './src/test/setup.ts',
      restoreMocks: true,
      // The tests are CPU-bound: a fork per logical core oversubscribes the physical ones and pushes long flows past 5 s.
      maxWorkers: '50%',
      // Rendering is CPU-bound, so a saturated machine pushes 3 s tests past the default 5 s; nothing here waits on time.
      testTimeout: 15_000,
      // Far from the fixtures' Europe/Prague: the centre's zone, never the browser's, must drive every time shown.
      env: { TZ: 'America/Los_Angeles' },
    },
  }
})
