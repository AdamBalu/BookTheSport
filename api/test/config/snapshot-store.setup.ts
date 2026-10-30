import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Like document-store.setup.ts: every spec file gets its own empty snapshot store, shared by every app it creates (the
// two-database restore of snapshots.e2e-spec.ts relies on that), and nothing is written into the working tree.
const storeDir = mkdtempSync(join(tmpdir(), 'bts-snapshots-'))
process.env.SNAPSHOT_STORE_DIR = storeDir

afterAll(() => {
  rmSync(storeDir, { recursive: true, force: true })
})
