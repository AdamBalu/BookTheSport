import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Runs before each spec file imports the app: every spec gets its own empty document store (design §3), so no spec
// sees another's files and nothing is written into the working tree.
const storeDir = mkdtempSync(join(tmpdir(), 'bts-documents-'))
process.env.DOCUMENT_STORE_DIR = storeDir

afterAll(() => {
  rmSync(storeDir, { recursive: true, force: true })
})
