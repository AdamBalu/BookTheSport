import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { adapt } from '../adapt/adapt'
import { AdaptError } from '../adapt/profile'
import { renderTemplates } from '../format/render-templates'

/** `npm run` starts in `api/`, so the published guide is one level up. */
const DEFAULT_TEMPLATES_DIR = '../docs/import'
const USAGE = `Usage: npm run import -- templates [--out <dir>]
       npm run import -- adapt --profile <json> --in <dir> --out <dir>
`

const flagValue = (args: readonly string[], name: string): string | undefined => {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? undefined : args[index + 1]
}

const usageError = (): void => {
  process.stderr.write(USAGE)
  process.exitCode = 1
}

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

/** Counts only. An unexpected error's own message can quote a source cell, so only its class name is printed. */
const runAdapt = async (profile: string, input: string, out: string): Promise<void> => {
  try {
    const { rows } = await adapt({ profile, in: input, out })
    for (const [file, count] of Object.entries(rows)) {
      process.stdout.write(`${file}: ${String(count)} rows\n`)
    }
  } catch (err) {
    const message =
      err instanceof AdaptError ? `${err.code}: ${err.message}` : err instanceof Error ? err.name : 'Error'
    process.stderr.write(`adapt refused. ${message}\n`)
    process.exitCode = 1
  }
}

/**
 * The import tool's entry (data-migration design §2.1). `templates` and `adapt` dispatch before any Nest bootstrap, so
 * they need no env file and no database.
 */
const main = async (): Promise<void> => {
  const [command, ...args] = process.argv.slice(2)
  const out = flagValue(args, 'out')
  if (command === 'templates' && (out !== undefined || !args.includes('--out'))) {
    writeTemplates(out ?? DEFAULT_TEMPLATES_DIR)
    return
  }
  const profile = flagValue(args, 'profile')
  const input = flagValue(args, 'in')
  if (command === 'adapt' && profile && input && out) {
    await runAdapt(profile, input, out)
    return
  }
  usageError()
}

void main()
