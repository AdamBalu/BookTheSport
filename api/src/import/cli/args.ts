import { CommandName, COMMANDS } from './commands'

const FLAG_PREFIX = '--'

export interface ParsedCommand {
  command: CommandName
  /** A switch that is set holds `SWITCH_SET`. */
  flags: Readonly<Record<string, string>>
}

const SWITCH_SET = 'true'

/** The command line is wrong. It names a flag, never a value, because a value can be anything the operator pasted. */
export class UsageError extends Error {}

const isCommand = (name: string | undefined): name is CommandName => name !== undefined && Object.hasOwn(COMMANDS, name)

/** By the table in `commands.ts`: an unknown command or flag, a missing value or a repeated flag is refused. */
export function parseArgs(argv: readonly string[]): ParsedCommand {
  const [command, ...rest] = argv
  if (!isCommand(command)) throw new UsageError('Unknown command.')
  const spec: Readonly<Record<string, string>> = COMMANDS[command].flags
  const flags: Record<string, string> = {}
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i] ?? ''
    if (!token.startsWith(FLAG_PREFIX)) throw new UsageError('Unexpected argument: every value follows its flag.')
    const name = token.slice(FLAG_PREFIX.length)
    if (!Object.hasOwn(spec, name)) throw new UsageError(`Unknown flag for ${command}.`)
    if (Object.hasOwn(flags, name)) throw new UsageError(`--${name} is given twice.`)
    if (spec[name] === 'switch') {
      flags[name] = SWITCH_SET
      continue
    }
    const value = rest[i + 1]
    if (value === undefined || value.startsWith(FLAG_PREFIX)) throw new UsageError(`--${name} needs a value.`)
    flags[name] = value
    i += 1
  }
  for (const [name, kind] of Object.entries(spec)) {
    if (kind === 'required' && !Object.hasOwn(flags, name)) throw new UsageError(`${command} needs --${name}.`)
  }
  return { command, flags }
}

/** The value of a flag the table requires: `parseArgs` has already refused a command line without it. */
export function requiredFlag(parsed: ParsedCommand, name: string): string {
  const value = parsed.flags[name]
  if (value === undefined) throw new UsageError(`${parsed.command} needs --${name}.`)
  return value
}
