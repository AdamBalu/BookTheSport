import { dropRunDatabases, readPgSmokeRun } from '../pg-db'

/** Drops the run's template and every per-app copy (pg-global-setup.ts); never any other database. */
export default async function pgGlobalTeardown(): Promise<void> {
  const run = readPgSmokeRun()
  if (!run) return
  const dropped = await dropRunDatabases(run)
  process.stdout.write(`  test:e2e:pg dropped ${String(dropped)} databases of ${run.template}\n`)
}
