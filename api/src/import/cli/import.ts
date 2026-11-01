import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { adapt } from '../adapt/adapt'
import { AdaptError } from '../adapt/profile'
import { renderTemplates } from '../format/render-templates'
import { parseArgs, ParsedCommand, requiredFlag, UsageError } from './args'
import { COMMANDS, usage } from './commands'

/** `npm run` starts in `api/`, so the published guide is one level up. */
const DEFAULT_TEMPLATES_DIR = '../docs/import'

const parsedCommandLine = (): ParsedCommand | null => {
  try {
    return parseArgs(process.argv.slice(2))
  } catch (err) {
    if (!(err instanceof UsageError)) throw err
    process.stderr.write(`${err.message}\n${usage()}`)
    process.exitCode = 1
    return null
  }
}

/** Loaded here, not on top: the module validates the env as it loads, and `adapt` and `templates` need none. */
const runOnDatabase = async (): Promise<void> => {
  const [{ runTask }, { ImportCliModule }, { ImportCliTask }] = await Promise.all([
    import('../../cron/utils/run-task'),
    import('./import-cli.module'),
    import('./import-cli.task'),
  ])
  await runTask(ImportCliModule, ImportCliTask)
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
  const parsed = parsedCommandLine()
  if (!parsed) return
  if (parsed.command === 'templates') {
    writeTemplates(parsed.flags.out ?? DEFAULT_TEMPLATES_DIR)
    return
  }
  if (parsed.command === 'adapt') {
    await runAdapt(requiredFlag(parsed, 'profile'), requiredFlag(parsed, 'in'), requiredFlag(parsed, 'out'))
    return
  }
  if (COMMANDS[parsed.command].runs === 'not_built') {
    process.stderr.write(`${parsed.command} is not built yet.\n`)
    process.exitCode = 1
    return
  }
  await runOnDatabase()
}

void main()
