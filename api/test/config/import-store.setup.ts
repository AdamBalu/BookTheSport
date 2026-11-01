import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Like snapshot-store.setup.ts: every spec file gets its own empty import store, and nothing is written into the working tree.
const storeDir = mkdtempSync(join(tmpdir(), 'bts-import-'))
process.env.IMPORT_STORE_DIR = storeDir

afterAll(() => {
  rmSync(storeDir, { recursive: true, force: true })
})
