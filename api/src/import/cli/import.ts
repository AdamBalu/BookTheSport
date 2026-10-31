import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { renderTemplates } from '../format/render-templates'

/** `npm run` starts in `api/`, so the published guide is one level up. */
const DEFAULT_TEMPLATES_DIR = '../docs/import'
const USAGE = 'Usage: npm run import -- templates [--out <dir>]\n'
const OUT_FLAG = '--out'

const writeTemplates = (out: string): void => {
  const dir = resolve(out)
  const rendered = renderTemplates()
  for (const [relative, content] of rendered) {
    const path = join(dir, relative)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  process.stdout.write(`Wrote ${String(rendered.size)} files to ${dir}\n`)
}

/**
 * The import tool's entry (data-migration design §2.1). `templates` dispatches before any Nest bootstrap, so it needs no
 * env file and no database.
 */
const main = (): void => {
  const [command, ...args] = process.argv.slice(2)
  const flag = args.indexOf(OUT_FLAG)
  const out = flag === -1 ? DEFAULT_TEMPLATES_DIR : args[flag + 1]
  if (command === 'templates' && out) {
    writeTemplates(out)
    return
  }
  process.stderr.write(USAGE)
  process.exitCode = 1
}

main()
