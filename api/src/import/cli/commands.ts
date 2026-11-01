type FlagKind = 'required' | 'optional' | 'switch'

/** `local`: dispatched before any Nest bootstrap, so no env file and no database (plan P10). */
type CommandRuns = 'local' | 'database' | 'not_built'

interface CommandSpec {
  flags: Readonly<Record<string, FlagKind>>
  runs: CommandRuns
}

/** Every command and flag of the tool (data migration design §2.1, plan P10). `args.ts` refuses anything else. */
export const COMMANDS = {
  templates: { flags: { out: 'optional' }, runs: 'local' },
  adapt: { flags: { profile: 'required', in: 'required', out: 'required' }, runs: 'local' },
  'grant-check': { flags: { batch: 'required' }, runs: 'database' },
  stage: {
    flags: { centre: 'required', source: 'required', grant: 'required', dir: 'required' },
    runs: 'database',
  },
  check: { flags: { batch: 'required', grant: 'optional', out: 'optional' }, runs: 'database' },
  commit: {
    flags: { batch: 'required', report: 'required', 'accept-skips': 'required', grant: 'optional' },
    runs: 'not_built',
  },
  verify: { flags: { batch: 'required', grant: 'optional' }, runs: 'not_built' },
  revert: { flags: { batch: 'required', grant: 'optional' }, runs: 'not_built' },
  golive: { flags: { centre: 'required', confirm: 'switch', 'drop-pending': 'switch' }, runs: 'not_built' },
  'archive-source': { flags: { centre: 'required', source: 'required' }, runs: 'not_built' },
  prelive: { flags: { centre: 'required' }, runs: 'not_built' },
} as const satisfies Record<string, CommandSpec>

export type CommandName = keyof typeof COMMANDS

const flagUsage = ([name, kind]: [string, FlagKind]): string => {
  if (kind === 'switch') return `[--${name}]`
  return kind === 'optional' ? `[--${name} <value>]` : `--${name} <value>`
}

/** The usage text, built from the table. */
export const usage = (): string => {
  const lines = Object.entries<CommandSpec>(COMMANDS).map(([name, { flags }]) =>
    [`  npm run import -- ${name}`, ...Object.entries(flags).map(flagUsage)].join(' '),
  )
  return `Commands:\n${lines.join('\n')}\n`
}
