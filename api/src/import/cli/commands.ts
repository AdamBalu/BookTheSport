type FlagKind = 'required' | 'optional' | 'switch'

interface CommandSpec {
  flags: Readonly<Record<string, FlagKind>>
}

/** Every command and flag of the tool (data migration design §2.1, plan P10). `args.ts` refuses anything else. */
export const COMMANDS = {
  templates: { flags: { out: 'optional' } },
  adapt: { flags: { profile: 'required', in: 'required', out: 'required' } },
  'grant-check': { flags: { batch: 'required' } },
  stage: {
    flags: { centre: 'required', source: 'required', grant: 'required', dir: 'required' },
  },
  check: { flags: { batch: 'required', grant: 'optional', out: 'optional' } },
  commit: {
    flags: { batch: 'required', report: 'required', 'accept-skips': 'required', grant: 'optional' },
  },
  verify: { flags: { batch: 'required', grant: 'optional', out: 'optional' } },
  revert: { flags: { batch: 'required', grant: 'optional' } },
  golive: { flags: { centre: 'required', confirm: 'switch', 'drop-pending': 'switch' } },
  'archive-source': { flags: { centre: 'required', source: 'required' } },
  prelive: { flags: { centre: 'required' } },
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
