import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

import { SnapshotKind, SnapshotStatus } from '../../generated/prisma'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { parseArgs, ParsedCommand, UsageError } from '../../src/import/cli/args'
import { COMMANDS } from '../../src/import/cli/commands'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { createTestTaskContext } from '../create-app'
import { inCentre } from '../utils/centre.utils'

const API_DIR = join(__dirname, '../..')
const ENTRY = join('src', 'import', 'cli', 'import.ts')
const JIH = CENTRE_IDS.jih
const BATCH = '01a1c4b0-70e0-7060-8439-000000000001'

/** The real entry, with an env that holds no configuration at all: nothing here may need one. */
const cli = (...args: string[]) =>
  spawnSync(process.execPath, ['-r', 'ts-node/register', ENTRY, ...args], {
    cwd: API_DIR,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TS_NODE_PROJECT: 'tsconfig.test.json',
      TS_NODE_TRANSPILE_ONLY: 'true',
    },
  })

const parsed = (...argv: string[]): ParsedCommand => parseArgs(argv)

/**
 * Data migration design §2.1, §20 case 8, plan P6, P10: the tool's own root module runs no api lifecycle hook, and its
 * command line is a table: anything else is refused, listing the commands.
 */
describe('The import CLI', () => {
  describe('ImportCliModule', () => {
    it('booting leaves a running snapshot row running', async () => {
      let snapshotId = ''
      const { context, db } = await createTestTaskContext(ImportCliModule, async (owner) => {
        await seedCentres(owner)
        snapshotId = await inCentre(owner, JIH, async (tx) => {
          const row = await tx.centreSnapshot.create({
            data: { centreId: JIH, kind: SnapshotKind.pre_import, status: SnapshotStatus.running },
            select: { id: true },
          })
          return row.id
        })
      })
      try {
        const row = await inCentre(db, JIH, (tx) =>
          tx.centreSnapshot.findUniqueOrThrow({
            where: { id: snapshotId },
            select: { status: true, failureCode: true },
          }),
        )
        expect(row).toEqual({ status: SnapshotStatus.running, failureCode: null })
      } finally {
        await context.close()
      }
    })
  })

  describe('the entry', () => {
    it('unknown command exits non-zero, listing the commands', () => {
      const run = cli('nonsense')
      expect(run.status).toBe(1)
      expect(run.stderr).toContain('Unknown command.')
      for (const name of Object.keys(COMMANDS)) expect(run.stderr).toContain(`npm run import -- ${name}`)
    }, 120_000)

    it('no command at all exits non-zero', () => {
      expect(cli().status).toBe(1)
    }, 120_000)

    it('an unknown flag exits non-zero, and the message does not echo it', () => {
      const run = cli('adapt', '--profile', 'p', '--in', 'i', '--out', 'o', '--jana@example.com', 'x')
      expect(run.status).toBe(1)
      expect(run.stderr).toContain('Unknown flag for adapt.')
      expect(run.stderr).not.toContain('jana@example.com')
    }, 120_000)

    it('a command not yet built says so and exits non-zero, with no env and no database', () => {
      const run = cli('stage', '--centre', 'jih', '--source', 'fake', '--grant', 'g', '--dir', 'd')
      expect(run.status).toBe(1)
      expect(run.stderr).toContain('stage is not built yet.')
    }, 120_000)
  })

  describe('parseArgs', () => {
    it('takes every flag of the table', () => {
      expect(parsed('grant-check', '--batch', BATCH)).toEqual({ command: 'grant-check', flags: { batch: BATCH } })
      expect(parsed('templates')).toEqual({ command: 'templates', flags: {} })
      expect(parsed('golive', '--centre', 'jih', '--confirm')).toEqual({
        command: 'golive',
        flags: { centre: 'jih', confirm: 'true' },
      })
    })

    it.each([
      ['an inherited name is no command', ['constructor'], 'Unknown command.'],
      ['an inherited name is no flag', ['check', '--batch', BATCH, '--constructor', 'x'], 'Unknown flag for check.'],
      ['a flag of another command', ['check', '--batch', BATCH, '--grant', 'x'], 'Unknown flag for check.'],
      ['a required flag missing', ['check'], 'check needs --batch.'],
      ['a value missing at the end', ['check', '--batch'], '--batch needs a value.'],
      ['a flag where a value belongs', ['templates', '--out', '--out'], '--out needs a value.'],
      ['a flag given twice', ['check', '--batch', BATCH, '--batch', BATCH], '--batch is given twice.'],
      ['a bare value', ['check', BATCH], 'Unexpected argument: every value follows its flag.'],
    ])('refuses %s', (_name, argv, message) => {
      expect(() => parseArgs(argv)).toThrow(new UsageError(message))
    })
  })
})
