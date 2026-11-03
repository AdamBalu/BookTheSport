#!/usr/bin/env node
//
// One-command test stack: a database copied from a seeded template, an api and a web server, all private to a number n.
//
//   node scripts/test-stack.mjs template            build the seeded template for this checkout if it is missing
//   node scripts/test-stack.mjs prepare [--preview] everything up needs except processes (Prisma client, builds, template)
//   node scripts/test-stack.mjs up <n> [--preview] [--ttl-min 180]
//   node scripts/test-stack.mjs down <n>
//   node scripts/test-stack.mjs status
//   node scripts/test-stack.mjs unlink              remove this worktree's node_modules junctions before `git worktree remove`
//
// Stack n gets: database bts_stack_<n>, the api on 127.0.0.1:<8300+n>, the web server on 127.77.0.<n>:5173 (Keycloak's
// redirect URIs allow only the ports 5173 and 4173, so every stack keeps 5173 on its own loopback address), and
// ~/.bts-test-stack/stacks/<n>/ with env.sh, env.ps1, env.json, the logs, its document store and its Vite cache.
//
// It never touches the ports 4173 and 8113-8115 or the database bookthesport, and stops only the process ids it recorded,
// after checking that each still is the process it started.

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import net from 'node:net'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv, styleText } from 'node:util'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const API = join(ROOT, 'api')
const WEB = join(ROOT, 'web')
export const STACK_HOME = process.env.BTS_STACK_HOME ?? join(homedir(), '.bts-test-stack')

const WEB_PORT = 5173
const API_PORT_BASE = 8300
const FAKE_COMGATE_PORT_BASE = 8600
const FORBIDDEN_PORTS = new Set([4173, 8113, 8114, 8115])
const MAX_N = 199
const TEMPLATE_PREFIX = 'bts_template_'
const TEMPLATES_KEPT = 4
const TEMPLATE_LOCK_KEY = 7_725_101
const DEFAULT_TTL_MIN = 180
const HEALTH_TIMEOUT_MS = 180_000
const BUILD_LOCK_STALE_MS = 15 * 60_000
const POLL_MS = 500
const KEEPER_POLL_MS = 1_000
const MAX_RESTARTS = 5

const log = (message) => console.log(`[test-stack] ${message}`)
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const toPosix = (path) => path.replace(/\\/g, '/')

// ---- names: every database this script creates or drops goes through these

export const stackDatabase = (n) => `bts_stack_${String(n)}`
const OURS = /^bts_(stack_\d+|template_[0-9a-f]+(_building)?)$/

const quoted = (database) => {
  if (!OURS.test(database)) throw new Error(`Refusing to touch database "${database}": not a test-stack database.`)
  return `"${database}"`
}

export const addressesOf = (n) => {
  if (!Number.isInteger(n) || n < 1 || n > MAX_N)
    throw new Error(`n must be a whole number from 1 to ${String(MAX_N)}.`)
  const apiPort = API_PORT_BASE + n
  if (FORBIDDEN_PORTS.has(apiPort)) throw new Error(`Port ${String(apiPort)} belongs to the live copy.`)
  return {
    apiPort,
    fakeComgatePort: FAKE_COMGATE_PORT_BASE + n,
    webAddress: `127.77.0.${String(n)}`,
    webPort: WEB_PORT,
  }
}

// ---- hashing

const filesUnder = (path) => {
  if (!existsSync(path)) return []
  if (!statSync(path).isDirectory()) return [path]
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

const hashOf = (paths, extra = '') => {
  const hash = createHash('sha256').update(extra)
  for (const file of paths.flatMap(filesUnder).sort()) {
    hash
      .update(toPosix(relative(ROOT, file)))
      .update('\0')
      .update(readFileSync(file))
      .update('\0')
  }
  return hash.digest('hex').slice(0, 16)
}

const pragueDay = (now = new Date()) => now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' })

// The seed writes dates relative to today, so a template lives for one centre-calendar day.
export const templateName = (day = pragueDay()) =>
  `${TEMPLATE_PREFIX}${hashOf(
    [join(API, 'prisma', 'migrations'), join(API, 'prisma', 'seed'), join(API, 'prisma', 'schema.prisma')],
    day,
  )}`

// ---- environment

const baseApiEnv = () => parseEnv(readFileSync(join(API, '.example.env'), 'utf8'))

const withDatabase = (url, database) => {
  const parsed = new URL(url)
  parsed.pathname = `/${database}`
  return parsed.toString()
}

const databaseEnv = (database) => {
  const base = baseApiEnv()
  return {
    DATABASE_URL: withDatabase(base.DATABASE_URL, database),
    MIGRATION_DATABASE_URL: withDatabase(base.MIGRATION_DATABASE_URL, database),
    PLATFORM_DATABASE_URL: withDatabase(base.PLATFORM_DATABASE_URL, database),
  }
}

const writeEnvFile = (path, env) =>
  writeFileSync(
    path,
    `${Object.entries(env)
      .map(([key, value]) => `${key}=${/[#"'\n]/.test(value) ? JSON.stringify(value) : value}`)
      .join('\n')}\n`,
  )

// ---- child processes of a build step (never a shell: node runs the tool's own entry file)

const runTool = (label, cwd, args, env = {}) => {
  log(label)
  const started = Date.now()
  const result = spawnSync(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.status !== 0) {
    throw new Error(`${label} failed:\n${result.stdout}\n${result.stderr}`)
  }
  log(`${label}: ${String(Math.round((Date.now() - started) / 1000))} s`)
}

// ---- this checkout: node_modules links, builds with stamps

const mainCheckout = () => {
  const commonDir = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: ROOT,
    encoding: 'utf8',
  }).stdout.trim()
  return dirname(commonDir)
}

// mobile/ joins when the checkout has it, so a worktree's mobile verify finds its node_modules too.
export const linkedWorkspaces = (root = ROOT) => [
  'api',
  'web',
  'e2e',
  ...(existsSync(join(root, 'mobile', 'package.json')) ? ['mobile'] : []),
]

// A worktree shares the main checkout's node_modules through a junction (a symlink off Windows).
const ensureNodeModules = () => {
  const main = mainCheckout()
  for (const workspace of linkedWorkspaces()) {
    const link = join(ROOT, workspace, 'node_modules')
    if (existsSync(link)) continue
    const target = join(main, workspace, 'node_modules')
    if (resolve(main) === resolve(ROOT) || !existsSync(target)) {
      throw new Error(`${workspace}/node_modules is missing: run npm install in ${join(main, workspace)}.`)
    }
    symlinkSync(target, link, 'junction')
    log(
      `linked ${workspace}/node_modules -> ${target} (remove with "test-stack.mjs unlink" before git worktree remove)`,
    )
  }
}

const unlinkNodeModules = () => {
  if (resolve(mainCheckout()) === resolve(ROOT))
    throw new Error('This is the main checkout: its node_modules are real.')
  for (const workspace of linkedWorkspaces()) {
    const link = join(ROOT, workspace, 'node_modules')
    if (existsSync(link) && lstatSync(link).isSymbolicLink()) {
      rmdirSync(link)
      log(`removed the link ${workspace}/node_modules`)
    }
  }
}

const buildDir = () => join(STACK_HOME, 'builds', createHash('sha256').update(ROOT).digest('hex').slice(0, 16))

// Two `up`s of one checkout at once build once: a directory is the lock, a stale one is taken over.
const withBuildLock = async (work) => {
  const dir = buildDir()
  mkdirSync(dir, { recursive: true })
  const lock = join(dir, 'lock')
  for (;;) {
    try {
      mkdirSync(lock)
      break
    } catch {
      if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs > BUILD_LOCK_STALE_MS)
        rmSync(lock, { recursive: true, force: true })
      await sleep(POLL_MS)
    }
  }
  try {
    return await work()
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
}

// Runs `build` only when the sources' hash differs from the last build of this checkout or the output is gone.
const stamped = (name, sources, output, build) => {
  const stampFile = join(buildDir(), `${name}.stamp`)
  const hash = hashOf(sources)
  const current = existsSync(stampFile) ? readFileSync(stampFile, 'utf8') : ''
  if (current === hash && existsSync(output)) return
  build()
  writeFileSync(stampFile, hash)
}

const buildCheckout = ({ preview }) =>
  withBuildLock(() => {
    ensureNodeModules()
    const prismaCli = join('node_modules', 'prisma', 'build', 'index.js')
    stamped('prisma', [join(API, 'prisma', 'schema.prisma')], join(API, 'generated', 'prisma'), () => {
      runTool('prisma generate', API, [prismaCli, 'generate'], {
        ...databaseEnv('postgres'),
        DOTENV_CONFIG_PATH: join(API, '.example.env'),
      })
    })
    stamped(
      'api',
      [
        join(API, 'src'),
        join(API, 'prisma', 'schema.prisma'),
        join(API, 'tsconfig.json'),
        join(API, 'tsconfig.build.json'),
        join(API, 'nest-cli.json'),
      ],
      join(API, 'dist', 'main.js'),
      () => {
        runTool('nest build', API, [join('node_modules', '@nestjs', 'cli', 'bin', 'nest.js'), 'build'])
      },
    )
    stamped('api-client', [join(API, 'openapi.json'), join(WEB, 'orval.config.ts')], join(WEB, 'src', 'api'), () => {
      runTool('generate-api', WEB, [
        join('node_modules', 'orval', 'dist', 'bin', 'orval.mjs'),
        '--config',
        'orval.config.ts',
      ])
    })
    if (preview) {
      stamped(
        'web',
        [join(WEB, 'src'), join(WEB, 'public'), join(WEB, 'index.html'), join(WEB, 'vite.config.ts')],
        join(WEB, 'dist', 'index.html'),
        () => {
          runTool('vite build', WEB, [
            join('node_modules', 'vite', 'bin', 'vite.js'),
            'build',
            '--configLoader',
            'runner',
            '--logLevel',
            'warn',
          ])
        },
      )
    }
  })

// ---- PostgreSQL (the api's own driver, as the schema owner, on the cluster's maintenance database)

const onCluster = async (work) => {
  const { Client } = createRequire(join(API, 'package.json'))('pg')
  const client = new Client({
    connectionString: withDatabase(baseApiEnv().MIGRATION_DATABASE_URL, 'postgres'),
    connectionTimeoutMillis: 5_000,
  })
  await client.connect()
  try {
    return await work(client)
  } finally {
    await client.end()
  }
}

const databaseExists = async (client, database) =>
  (await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [database])).rowCount === 1

const templateDocuments = (name) => join(STACK_HOME, 'templates', name, 'documents')

const pruneTemplates = async (client, keep) => {
  const { rows } = await client.query(
    `SELECT datname, shobj_description(oid, 'pg_database') AS built FROM pg_database
     WHERE datname LIKE 'bts\\_template\\_%' ORDER BY built DESC NULLS LAST`,
  )
  const today = pragueDay()
  const olds = rows
    .map((row, index) => ({ ...row, index }))
    .filter(({ datname, built, index }) => datname !== keep && (index >= TEMPLATES_KEPT || !built?.startsWith(today)))
  for (const { datname } of olds) {
    try {
      await client.query(`ALTER DATABASE ${quoted(datname)} IS_TEMPLATE false`)
      await client.query(`DROP DATABASE ${quoted(datname)}`)
      rmSync(join(STACK_HOME, 'templates', datname), {
        recursive: true,
        force: true,
      })
      log(`dropped the old template ${datname}`)
    } catch (error) {
      log(`kept ${datname} for now: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

// Migrate and seed once. An advisory lock queues concurrent builders (PostgreSQL frees it if a builder dies), and the
// final name appears only by renaming a finished database, so a copy never starts from a half-built template.
const ensureTemplate = () =>
  onCluster(async (client) => {
    const name = templateName()
    if (await databaseExists(client, name)) return name
    await client.query('SELECT pg_advisory_lock($1)', [TEMPLATE_LOCK_KEY])
    try {
      if (await databaseExists(client, name)) return name
      const started = Date.now()
      const building = `${name}_building`
      await client.query(`DROP DATABASE IF EXISTS ${quoted(building)} WITH (FORCE)`)
      await client.query(`CREATE DATABASE ${quoted(building)} OWNER bookthesport`)
      const documents = templateDocuments(name)
      rmSync(documents, { recursive: true, force: true })
      mkdirSync(documents, { recursive: true })
      const envFile = join(STACK_HOME, 'templates', name, 'api.env')
      const env = {
        ...baseApiEnv(),
        ...databaseEnv(building),
        DOCUMENT_STORE_DIR: documents,
      }
      writeEnvFile(envFile, env)
      const childEnv = { ...env, DOTENV_CONFIG_PATH: envFile }
      runTool('migrate', API, [join('node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], childEnv)
      runTool(
        'seed',
        API,
        [
          join('node_modules', 'ts-node', 'dist', 'bin.js'),
          '-P',
          'tsconfig.test.json',
          '-r',
          'dotenv/config',
          'prisma/seed/index.ts',
        ],
        childEnv,
      )
      await client.query(`ALTER DATABASE ${quoted(building)} RENAME TO ${quoted(name)}`)
      await client.query(`ALTER DATABASE ${quoted(name)} IS_TEMPLATE true`)
      await client.query(`COMMENT ON DATABASE ${quoted(name)} IS '${pragueDay()} ${new Date().toISOString()}'`)
      log(`template ${name} built in ${String(Math.round((Date.now() - started) / 1000))} s`)
      await pruneTemplates(client, name)
      return name
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [TEMPLATE_LOCK_KEY])
    }
  })

const copyTemplate = (template, database) =>
  onCluster(async (client) => {
    const started = Date.now()
    await client.query(`DROP DATABASE IF EXISTS ${quoted(database)} WITH (FORCE)`)
    await client.query(`CREATE DATABASE ${quoted(database)} TEMPLATE ${quoted(template)} OWNER bookthesport`)
    log(`${database} copied in ${String(Date.now() - started)} ms`)
  })

const dropDatabase = (database) =>
  onCluster((client) => client.query(`DROP DATABASE IF EXISTS ${quoted(database)} WITH (FORCE)`))

// ---- stack processes

const stackDir = (n) => join(STACK_HOME, 'stacks', String(n))
const stackFile = (n) => join(stackDir(n), 'stack.json')

const readStack = (n) => (existsSync(stackFile(n)) ? JSON.parse(readFileSync(stackFile(n), 'utf8')) : null)
// By renaming a finished file, so the watcher in e2e-parallel never reads half of one.
const writeStack = (stack) => {
  const temporary = `${stackFile(stack.n)}.${String(process.pid)}`
  writeFileSync(temporary, JSON.stringify(stack, null, 2))
  renameSync(temporary, stackFile(stack.n))
}

export const isAlive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const commandLineOf = (pid) => {
  const result =
    process.platform === 'win32'
      ? spawnSync(
          'powershell',
          ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${String(pid)}").CommandLine`],
          { encoding: 'utf8', windowsHide: true },
        )
      : spawnSync('ps', ['-o', 'args=', '-p', String(pid)], {
          encoding: 'utf8',
        })
  return result.stdout ?? ''
}

// A process id can be reused after a reboot: stop it only while its command line is still the one started here.
const stopProcess = async ({ pid, marker, name }) => {
  if (!isAlive(pid)) return
  // An empty answer under load (PowerShell started for every question) is no answer: ask again, or a server stays behind.
  let commandLine = commandLineOf(pid)
  for (let i = 0; i < 3 && commandLine.trim() === '' && isAlive(pid); i += 1) {
    await sleep(500)
    commandLine = commandLineOf(pid)
  }
  if (!toPosix(commandLine).includes(marker)) {
    log(`left ${String(pid)} alone: it is no longer this stack's ${name}`)
    return
  }
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      windowsHide: true,
      encoding: 'utf8',
    })
  } else {
    try {
      process.kill(-pid, 'SIGTERM')
      await sleep(2_000)
      if (isAlive(pid)) process.kill(-pid, 'SIGKILL')
    } catch {
      // It exited between the check and the signal.
    }
  }
  for (let i = 0; i < 20 && isAlive(pid); i += 1) await sleep(250)
  if (isAlive(pid)) throw new Error(`Could not stop ${name} (${String(pid)}).`)
}

const launch = (stack, name, { cwd, args, env }, logFlags) => {
  const output = openSync(join(stackDir(stack.n), `${name}.log`), logFlags)
  const exitLog = join(ROOT, 'scripts', 'stack-exit-log.mjs')
  const child = spawn(process.execPath, ['--require', exitLog, ...args], {
    cwd,
    env: { ...process.env, ...env },
    detached: true,
    windowsHide: true,
    stdio: ['ignore', output, output],
  })
  child.unref()
  closeSync(output)
  return child.pid
}

const startProcess = (stack, name, marker, cwd, args, env) => {
  const command = { cwd, args, env }
  stack.processes.push({ name, pid: launch(stack, name, command, 'w'), marker, command })
  writeStack(stack)
}

const portIsFree = (host, port) =>
  new Promise((done) => {
    const server = net.createServer()
    server.once('error', () => {
      done(false)
    })
    server.listen({ host, port, exclusive: true }, () => {
      server.close(() => {
        done(true)
      })
    })
  })

const answers = async (url, ok) => {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000) })
    return ok(response.status)
  } catch {
    return false
  }
}

const waitUntilHealthy = async (stack, name, url, ok = (status) => status === 200) => {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS
  const processOf = stack.processes.find((entry) => entry.name === name)
  while (Date.now() < deadline) {
    if (!isAlive(processOf.pid)) break
    if (await answers(url, ok)) return
    await sleep(POLL_MS)
  }
  const tail = readFileSync(join(stackDir(stack.n), `${name}.log`), 'utf8')
    .split('\n')
    .slice(-30)
    .join('\n')
  throw new Error(`${name} did not get healthy at ${url}. Last log lines:\n${tail}`)
}

const writeEnvExports = (stack) => {
  const dir = stackDir(stack.n)
  const env = {
    E2E_WEB_PORT: String(stack.webPort),
    E2E_WEB_ADDRESS: stack.webAddress,
    E2E_HOST_RESOLVER_RULES: `MAP *localhost ${stack.webAddress}`,
    E2E_BROWSER_CHANNEL: process.env.E2E_BROWSER_CHANNEL ?? 'chrome',
    E2E_PG_DATABASE: stack.database,
    E2E_API_LOG: toPosix(join(dir, 'api.log')),
    E2E_API_ENV_FILE: toPosix(join(dir, 'api.env')),
    E2E_API_DIR: toPosix(API),
    E2E_FAKE_COMGATE_URL: `http://127.0.0.1:${String(stack.fakeComgatePort)}`,
    // Every `-r dotenv/config` child of a spec (seed, cron tasks) reads the stack's settings, not api/.env.
    DOTENV_CONFIG_PATH: toPosix(join(dir, 'api.env')),
  }
  const quoteSh = (value) => `'${value.replace(/'/g, `'\\''`)}'`
  const quotePs = (value) => `'${value.replace(/'/g, "''")}'`
  writeFileSync(
    join(dir, 'env.sh'),
    `${Object.entries(env)
      .map(([key, value]) => `export ${key}=${quoteSh(value)}`)
      .join('\n')}\n`,
  )
  writeFileSync(
    join(dir, 'env.ps1'),
    `${Object.entries(env)
      .map(([key, value]) => `$env:${key} = ${quotePs(value)}`)
      .join('\n')}\n`,
  )
  writeFileSync(join(dir, 'env.json'), JSON.stringify(env, null, 2))
}

const printUsage = (stack) => {
  const dir = stackDir(stack.n)
  console.log(`
Stack ${String(stack.n)} is up (${stack.mode}, ${stack.database}, template ${stack.template}).
  web   http://jih.localhost:${String(stack.webPort)} on ${stack.webAddress} (in Chrome: --host-resolver-rules="MAP *localhost ${stack.webAddress}")
  api   http://127.0.0.1:${String(stack.apiPort)}
  fake  http://127.0.0.1:${String(stack.fakeComgatePort)} (the Comgate simulator; its /__control/ plays the scenarios)
  logs  ${toPosix(dir)}/api.log, web.log, comgate.log
Git Bash:    source "${toPosix(join(dir, 'env.sh'))}"
PowerShell:  . "${join(dir, 'env.ps1')}"
Then:        cd e2e && npx playwright test <spec>
Stop:        node scripts/test-stack.mjs down ${String(stack.n)}`)
}

const assertMayStart = async (n, addresses) => {
  const existing = readStack(n)
  if (existing?.processes.some(({ pid }) => isAlive(pid))) {
    if (existing.root !== ROOT) throw new Error(`Stack ${String(n)} belongs to ${existing.root}. Pick another number.`)
    return existing
  }
  if (existing) await down(n)
  if (!(await portIsFree('127.0.0.1', addresses.apiPort)))
    throw new Error(`Port ${String(addresses.apiPort)} is taken. Pick another number.`)
  if (!(await portIsFree('127.0.0.1', addresses.fakeComgatePort)))
    throw new Error(`Port ${String(addresses.fakeComgatePort)} is taken. Pick another number.`)
  if (!(await portIsFree(addresses.webAddress, addresses.webPort))) {
    const hint =
      process.platform === 'darwin'
        ? ` On macOS add the address first: sudo ifconfig lo0 alias ${addresses.webAddress}`
        : ''
    throw new Error(
      `${addresses.webAddress}:${String(addresses.webPort)} is not available. Pick another number.${hint}`,
    )
  }
  return null
}

const up = async (n, { preview, ttlMin }) => {
  const addresses = addressesOf(n)
  const running = await assertMayStart(n, addresses)
  const mode = preview ? 'preview' : 'dev'
  if (running?.mode === mode) {
    printUsage(running)
    return
  }
  if (running) await down(n)

  const started = Date.now()
  await buildCheckout({ preview })
  const template = await ensureTemplate()
  const database = stackDatabase(n)
  const dir = stackDir(n)
  // The Vite cache survives between runs of the same number; the rest is new for each stack.
  for (const old of ['documents', 'snapshots']) rmSync(join(dir, old), { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const stack = {
    n,
    root: ROOT,
    mode,
    database,
    template,
    ...addresses,
    processes: [],
    startedAt: new Date().toISOString(),
  }
  writeStack(stack)

  try {
    await copyTemplate(template, database)
    const documents = join(dir, 'documents')
    cpSync(templateDocuments(template), documents, { recursive: true })
    const apiEnv = {
      ...baseApiEnv(),
      ...databaseEnv(database),
      PORT: String(addresses.apiPort),
      HOST: '127.0.0.1',
      DOCUMENT_STORE_DIR: toPosix(documents),
      SNAPSHOT_STORE_DIR: toPosix(join(dir, 'snapshots')),
      // Each stack has its own simulator: a shared one would push every notification to one api.
      COMGATE_API_URL: `http://127.0.0.1:${String(addresses.fakeComgatePort)}/v2.0`,
      IMPORT_STORE_DIR: toPosix(join(dir, 'import')),
    }
    const apiEnvFile = join(dir, 'api.env')
    writeEnvFile(apiEnvFile, apiEnv)
    startProcess(stack, 'api', 'dist/main', API, [join('dist', 'main.js')], {
      ...apiEnv,
      DOTENV_CONFIG_PATH: apiEnvFile,
    })

    startProcess(
      stack,
      'comgate',
      'fake-comgate/server',
      API,
      [
        join('node_modules', 'ts-node', 'dist', 'bin.js'),
        '--transpile-only',
        '-P',
        'tsconfig.test.json',
        toPosix(join('test', 'mocks', 'fake-comgate', 'server.ts')),
      ],
      {
        FAKE_COMGATE_PORT: String(addresses.fakeComgatePort),
        FAKE_COMGATE_NOTIFY_URL: `http://127.0.0.1:${String(addresses.apiPort)}/payments/comgate/notify`,
      },
    )

    const viteArgs = [
      join('node_modules', 'vite', 'bin', 'vite.js'),
      ...(preview ? ['preview'] : []),
      '--configLoader',
      'runner',
      '--host',
      addresses.webAddress,
      '--port',
      String(addresses.webPort),
      '--strictPort',
    ]
    startProcess(stack, 'web', 'vite/bin/vite.js', WEB, viteArgs, {
      // Vite otherwise shuts down when stdin ends, and a detached process has none.
      CI: 'true',
      API_PROXY_TARGET: `http://127.0.0.1:${String(addresses.apiPort)}`,
      VITE_CACHE_DIR: toPosix(join(dir, 'vite-cache')),
    })

    startProcess(
      stack,
      'keeper',
      'test-stack.mjs',
      ROOT,
      [fileURLToPath(import.meta.url), '__keep', String(n), stack.startedAt, String(ttlMin)],
      {},
    )

    await waitUntilHealthy(stack, 'api', `http://127.0.0.1:${String(addresses.apiPort)}/health`)
    await waitUntilHealthy(stack, 'comgate', `http://127.0.0.1:${String(addresses.fakeComgatePort)}/ips-v4`)
    const web = `http://${addresses.webAddress}:${String(addresses.webPort)}`
    await waitUntilHealthy(stack, 'web', `${web}/api/c/jih/centre-context`)
    if (!preview) await answers(`${web}/src/main.tsx`, () => true)
    writeEnvExports(stack)
  } catch (error) {
    await down(n)
    throw error
  }
  log(`stack ${String(n)} ready in ${String(Math.round((Date.now() - started) / 1000))} s`)
  printUsage(stack)
}

async function down(n) {
  addressesOf(n)
  const stack = readStack(n)
  if (!stack) {
    log(`no stack ${String(n)}`)
    return
  }
  for (const entry of [...stack.processes].reverse()) {
    if (entry.pid !== process.pid) await stopProcess(entry)
  }
  await dropDatabase(stack.database)
  for (const old of ['documents', 'snapshots', 'stack.json'])
    rmSync(join(stackDir(n), old), { recursive: true, force: true })
  log(`stack ${String(n)} is down`)
}

// Runs beside the stack for its whole life. A web server or api that disappears comes back within a second (they hold no
// state, and web servers have been seen to vanish mid-run with no message); stack.json records each restart, and
// `gaveUp` after too many. At the end of the time to live it takes the stack down, so a forgotten one does not hold memory.
const keep = async (n, startedAt, ttlMin) => {
  const deadline = ttlMin > 0 ? Date.now() + ttlMin * 60_000 : Infinity
  while (Date.now() < deadline) {
    await sleep(KEEPER_POLL_MS)
    const stack = readStack(n)
    if (stack?.startedAt !== startedAt) return
    for (const entry of stack.processes) {
      if (entry.name === 'keeper' || isAlive(entry.pid)) continue
      const restarts = stack.restarts ?? []
      if (restarts.length >= MAX_RESTARTS) {
        writeStack({ ...stack, gaveUp: entry.name })
        return
      }
      entry.pid = launch(stack, entry.name, entry.command, 'a')
      writeStack({ ...stack, restarts: [...restarts, { name: entry.name, at: new Date().toISOString() }] })
    }
  }
  if (readStack(n)?.startedAt === startedAt) await down(n)
}

const status = async () => {
  const dirs = existsSync(join(STACK_HOME, 'stacks')) ? readdirSync(join(STACK_HOME, 'stacks')) : []
  const stacks = dirs.map((dir) => readStack(Number(dir))).filter(Boolean)
  if (stacks.length === 0) console.log('No stacks.')
  for (const stack of stacks) {
    const processes = stack.processes
      .map(({ name, pid }) => `${name} ${String(pid)} ${isAlive(pid) ? 'up' : styleText('red', 'DEAD')}`)
      .join(', ')
    console.log(
      `${String(stack.n).padStart(3)}  ${stack.mode.padEnd(7)} ${stack.database}  ${stack.webAddress}:${String(stack.webPort)} api :${String(stack.apiPort)}  since ${stack.startedAt}\n     ${stack.root}\n     ${processes}`,
    )
  }
  const templates = await onCluster(
    async (client) =>
      (
        await client.query(
          `SELECT datname, shobj_description(oid, 'pg_database') AS built FROM pg_database WHERE datname LIKE 'bts\\_template\\_%' ORDER BY 2 DESC NULLS LAST`,
        )
      ).rows,
  )
  console.log(`Templates (this checkout wants ${templateName()}):`)
  for (const { datname, built } of templates) console.log(`  ${datname}  ${built ?? 'unfinished'}`)
}

// ---- command line

const numberArgument = (value) => {
  const n = Number(value)
  addressesOf(n)
  return n
}

const flagValue = (args, flag, fallback) => {
  const index = args.indexOf(flag)
  return index >= 0 ? args[index + 1] : fallback
}

const main = async () => {
  const [command, first, ...rest] = process.argv.slice(2)
  const flags = [first, ...rest].filter(Boolean)
  switch (command) {
    case 'template':
      await buildCheckout({ preview: false })
      log(`template ${await ensureTemplate()} is ready`)
      break
    case 'prepare':
      await buildCheckout({ preview: flags.includes('--preview') })
      log(`template ${await ensureTemplate()} is ready`)
      break
    case 'up':
      await up(numberArgument(first), {
        preview: flags.includes('--preview'),
        ttlMin: Number(flagValue(flags, '--ttl-min', DEFAULT_TTL_MIN)),
      })
      break
    case 'down':
      await down(numberArgument(first))
      break
    case 'status':
      await status()
      break
    case 'unlink':
      unlinkNodeModules()
      break
    case '__keep':
      await keep(numberArgument(first), rest[0], Number(rest[1]))
      break
    default:
      console.error(
        'Usage: test-stack.mjs template | prepare [--preview] | up <n> [--preview] [--ttl-min 180] | down <n> | status | unlink',
      )
      process.exit(2)
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
