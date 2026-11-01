#!/usr/bin/env node
//
// The Playwright suite in parallel: each shard has its own stack (scripts/test-stack.mjs) and one worker.
//
//   node scripts/e2e-parallel.mjs [--shards 4] [--first-n 41] [--specs a.spec.ts,b.spec.ts] [--preview] [--report-dir <dir>]
//                                 [--record-durations] [--force]
//
// Specs go to shards by the durations in e2e/spec-durations.json, longest first; specs that must not run at the same time
// stay together ("sameShard" in e2e/spec-map.json). Stacks run Vite dev like the single-worker runs; --preview serves the production build.
// A dev run with reception-calendar.spec.ts ends with its first paint budget on a production stack of its own: it skips on dev. Each run
// leaves <report-dir>/summary.txt, merged.json, shard-<i>.log and shard-<i>.json. Exit code 0 only if every test passed.

import { spawn, spawnSync } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { freemem } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'

import { STACK_HOME } from './test-stack.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const E2E = join(ROOT, 'e2e')
const SPEC_DIR = join(E2E, 'web', 'specs')
const STACK_SCRIPT = join(ROOT, 'scripts', 'test-stack.mjs')
const DURATIONS_FILE = join(E2E, 'spec-durations.json')
const STACK_TTL_MIN = 240
const GB = 1024 ** 3
const MEMORY_PER_SHARD_GB = 1.5
const FALLBACK_DURATION_MS = 60_000
const STACK_WATCH_MS = 5_000

// Longest first onto the lightest shard; a sameShard group is placed as one unit.
export const planShards = (specs, durations, sameShard, shardCount) => {
  const durationOf = (spec) => durations[spec] ?? FALLBACK_DURATION_MS
  const grouped = new Set(sameShard.flatMap((group) => group.specs))
  const units = [
    ...sameShard.map((group) => group.specs.filter((spec) => specs.includes(spec))),
    ...specs.filter((spec) => !grouped.has(spec)).map((spec) => [spec]),
  ]
    .filter((unit) => unit.length > 0)
    .map((unit) => ({
      specs: unit,
      ms: unit.reduce((sum, spec) => sum + durationOf(spec), 0),
    }))
    .sort((a, b) => b.ms - a.ms || a.specs[0].localeCompare(b.specs[0]))
  const shards = Array.from({ length: shardCount }, () => ({
    specs: [],
    ms: 0,
  }))
  for (const unit of units) {
    const lightest = shards.reduce((best, shard) => (shard.ms < best.ms ? shard : best))
    lightest.specs.push(...unit.specs)
    lightest.ms += unit.ms
  }
  return shards.filter((shard) => shard.specs.length > 0)
}

// The tests of Playwright's JSON report, flat, whatever the nesting of describes.
export const flattenReport = (report) => {
  const tests = []
  const walk = (suite, file) => {
    const suiteFile = suite.file ?? file
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        const last = test.results.at(-1)
        tests.push({
          file: basename((spec.file ?? suiteFile).replace(/\\/g, '/')),
          line: spec.line,
          title: spec.title,
          status: test.status,
          ms: test.results.reduce((sum, result) => sum + result.duration, 0),

          error: stripVTControlCharacters(last?.errors?.[0]?.message ?? '').split('\n')[0],
        })
      }
    }
    for (const child of suite.suites ?? []) walk(child, suiteFile)
  }
  for (const suite of report.suites ?? []) walk(suite, suite.file)
  return tests
}

const stackCommand = (...args) =>
  spawnSync(process.execPath, [STACK_SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  })

const BUDGET_SPEC = 'reception-calendar.spec.ts'
const BUDGET_TEST = 'first paint'

const startStack = (n, preview) =>
  new Promise((done, fail) => {
    const args = [STACK_SCRIPT, 'up', String(n), '--ttl-min', String(STACK_TTL_MIN), ...(preview ? ['--preview'] : [])]
    const child = spawn(process.execPath, args, {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    child.stderr.on('data', (chunk) => (output += chunk))
    child.on('exit', (code) => {
      if (code === 0) done()
      else fail(new Error(`Stack ${String(n)} did not start:\n${output}`))
    })
  })

const stopTree = (pid) => {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true })
  else process.kill(pid, 'SIGTERM')
}

const readStackFile = (n) => JSON.parse(readFileSync(join(STACK_HOME, 'stacks', String(n), 'stack.json'), 'utf8'))

// A stack that keeps losing a process fails every test left, one timeout at a time: stop the shard and name the process.
const watchStack = (shard, child, onDeath) => {
  const timer = setInterval(() => {
    const { gaveUp } = readStackFile(shard.n)
    if (!gaveUp) return
    clearInterval(timer)
    onDeath(`${gaveUp} of stack ${String(shard.n)} (see its log in ${join(STACK_HOME, 'stacks', String(shard.n))})`)
    stopTree(child.pid)
  }, STACK_WATCH_MS)
  return timer
}

const runShard = (shard, reportDir) =>
  new Promise((done) => {
    const env = JSON.parse(readFileSync(join(STACK_HOME, 'stacks', String(shard.n), 'env.json'), 'utf8'))
    const jsonPath = join(reportDir, `shard-${String(shard.index)}.json`)
    const logPath = join(reportDir, `shard-${String(shard.index)}.log`)
    const log = createWriteStream(logPath)
    const started = Date.now()
    const child = spawn(
      process.execPath,
      [
        join(E2E, 'node_modules', '@playwright', 'test', 'cli.js'),
        'test',
        '--workers=1',
        '--reporter=list,json',
        `--output=${join(reportDir, `shard-${String(shard.index)}-results`)}`,
        ...shard.specs,
      ],
      {
        cwd: E2E,
        env: {
          ...process.env,
          ...env,
          PLAYWRIGHT_JSON_OUTPUT_NAME: jsonPath,
          FORCE_COLOR: '0',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    const onOutput = (chunk) => {
      log.write(chunk)
      for (const line of chunk.toString().split('\n')) {
        if (/^\s+(x|✘)\s+\d+ /.test(line)) console.log(`[shard ${String(shard.index)}] ${line.trim()}`)
      }
    }
    child.stdout.on('data', onOutput)
    child.stderr.on('data', onOutput)
    let stackDied = null
    const watch = watchStack(shard, child, (what) => {
      stackDied = what
      console.error(`[shard ${String(shard.index)}] STOPPED: ${what} died`)
    })
    child.on('exit', (code) => {
      clearInterval(watch)
      log.end()
      const restarts = readStackFile(shard.n).restarts ?? []
      done({ ...shard, code, stackDied, restarts, wallMs: Date.now() - started, jsonPath, logPath })
    })
  })

const mergeResults = (results) => {
  const merged = results.map((result) => {
    const present = existsSync(result.jsonPath)
    const tests = present ? flattenReport(JSON.parse(readFileSync(result.jsonPath, 'utf8'))) : []
    const count = (status) => tests.filter((test) => test.status === status).length
    return {
      shard: result.index,
      stack: result.n,
      specs: result.specs,
      exitCode: result.code,
      wallMs: result.wallMs,
      log: result.logPath,
      reportMissing: !present,
      stackDied: result.stackDied,
      restarts: result.restarts,
      passed: count('expected'),
      failed: count('unexpected'),
      flaky: count('flaky'),
      skipped: count('skipped'),
      tests,
    }
  })
  return merged
}

const minutes = (ms) => `${(ms / 60_000).toFixed(1)} min`

// `failedStacks`: { n, shard, message } of a stack that never ran its shard; `runnerError`: the run itself stopped early.
export const summaryText = (merged, totalMs, failedStacks = [], runnerError = null) => {
  const sum = (key) => merged.reduce((total, shard) => total + shard[key], 0)
  const failures = merged.flatMap((shard) =>
    shard.tests
      .filter((test) => test.status === 'unexpected' || test.status === 'flaky')
      .map(
        (test) =>
          `  [shard ${String(shard.shard)}] ${test.status === 'flaky' ? 'FLAKY ' : ''}${test.file}:${String(test.line)} ${test.title}\n      ${test.error}`,
      ),
  )
  const crashed = merged.filter((shard) => shard.reportMissing || (shard.exitCode !== 0 && shard.failed === 0))
  const ok =
    sum('failed') === 0 &&
    sum('flaky') === 0 &&
    crashed.length === 0 &&
    merged.every((shard) => !shard.stackDied) &&
    failedStacks.length === 0 &&
    runnerError === null
  return {
    ok,
    text: [
      `${ok ? 'PASS' : 'FAIL'}: ${String(sum('passed'))} passed, ${String(sum('failed'))} failed, ${String(sum('flaky'))} flaky, ${String(sum('skipped'))} skipped in ${minutes(totalMs)} on ${String(merged.length)} shards`,
      ...merged.map(
        (shard) =>
          `  shard ${String(shard.shard)} (stack ${String(shard.stack)}): ${String(shard.passed)} passed, ${String(shard.failed)} failed, ${String(shard.skipped)} skipped, ${minutes(shard.wallMs)}, exit ${String(shard.exitCode)}, ${shard.specs.length.toString()} specs, log ${shard.log}`,
      ),
      ...failedStacks.map(
        ({ n, shard, message }) => `  shard ${String(shard)} did not run, stack ${String(n)} failed: ${message}`,
      ),
      ...(runnerError === null ? [] : [`  The run stopped early: ${runnerError}`]),
      ...crashed.map((shard) => `  shard ${String(shard.shard)} ended without a complete report: read its log.`),
      ...merged
        .filter((shard) => shard.stackDied)
        .map(
          (shard) => `  shard ${String(shard.shard)} was stopped early, not every spec ran: ${shard.stackDied} died.`,
        ),
      ...merged.flatMap((shard) =>
        shard.restarts.map(
          ({ name, at }) => `  shard ${String(shard.shard)}: ${name} disappeared and was restarted at ${at}.`,
        ),
      ),
      ...(failures.length > 0 ? ['Failures:', ...failures] : []),
    ].join('\n'),
  }
}

const recordDurations = (merged) => {
  const recorded = existsSync(DURATIONS_FILE) ? JSON.parse(readFileSync(DURATIONS_FILE, 'utf8')) : {}
  for (const shard of merged) {
    const perFile = {}
    for (const test of shard.tests) perFile[test.file] = (perFile[test.file] ?? 0) + test.ms
    Object.assign(recorded, perFile)
  }
  const sorted = Object.fromEntries(Object.entries(recorded).sort(([a], [b]) => a.localeCompare(b)))
  writeFileSync(DURATIONS_FILE, `${JSON.stringify(sorted, null, 2)}\n`)
}

const flagValue = (args, flag, fallback) => {
  const index = args.indexOf(flag)
  return index >= 0 ? args[index + 1] : fallback
}

const main = async () => {
  const args = process.argv.slice(2)
  const shardCount = Number(flagValue(args, '--shards', 4))
  const firstN = Number(flagValue(args, '--first-n', 41))
  const preview = args.includes('--preview')
  const only = flagValue(args, '--specs', null)?.split(',')
  const reportDir = flagValue(
    args,
    '--report-dir',
    join(STACK_HOME, 'runs', new Date().toISOString().replace(/[:.]/g, '-')),
  )
  mkdirSync(reportDir, { recursive: true })

  const specs = only ?? readdirSync(SPEC_DIR).filter((file) => file.endsWith('.spec.ts'))
  const { sameShard } = JSON.parse(readFileSync(join(E2E, 'spec-map.json'), 'utf8'))
  const durations = existsSync(DURATIONS_FILE) ? JSON.parse(readFileSync(DURATIONS_FILE, 'utf8')) : {}
  const shards = planShards(specs, durations, sameShard, shardCount).map((shard, index) => ({
    ...shard,
    index: index + 1,
    n: firstN + index,
  }))
  const budget =
    !preview && specs.includes(BUDGET_SPEC)
      ? { index: shards.length + 1, n: firstN + shards.length, specs: [BUDGET_SPEC, '-g', BUDGET_TEST] }
      : null
  for (const shard of shards) {
    console.log(`shard ${String(shard.index)}: ${minutes(shard.ms)} recorded, ${shard.specs.join(' ')}`)
  }
  const free = freemem() / GB
  if (free < shards.length * MEMORY_PER_SHARD_GB && !args.includes('--force')) {
    console.error(
      `Only ${free.toFixed(1)} GB of memory is available for ${String(shards.length)} shards: tests would time out. Wait, use fewer --shards, or pass --force.`,
    )
    process.exit(1)
  }

  const started = Date.now()
  const stopStacks = () => {
    for (const { n } of [...shards, ...(budget?.started ? [budget] : [])]) {
      const result = stackCommand('down', String(n))
      if (result.status !== 0) console.error(`Stack ${String(n)} did not stop: ${result.stderr}`)
    }
  }
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      stopStacks()
      process.exit(130)
    })
  }

  let exitCode = 1
  const results = []
  const failedStacks = []
  const failed = (shard, error) => {
    const message = error instanceof Error ? error.message : String(error)
    failedStacks.push({ n: shard.n, shard: shard.index, message })
    console.error(`[shard ${String(shard.index)}] ${message}`)
  }
  let runnerError = null
  try {
    // Builds and the template once, before the stacks start at the same moment.
    const prepared = stackCommand('prepare', ...(preview ? ['--preview'] : []))
    if (prepared.status !== 0) throw new Error(`prepare failed:\n${prepared.stdout}\n${prepared.stderr}`)
    // Every start is waited for: stopping a stack another process is still bringing up would leave its servers behind.
    const starts = await Promise.allSettled(shards.map((shard) => startStack(shard.n, preview)))
    const up = shards.filter((shard, index) => {
      const start = starts[index]
      if (start.status === 'rejected') failed(shard, start.reason)
      return start.status === 'fulfilled'
    })
    console.log(`${String(up.length)} of ${String(shards.length)} stacks up in ${minutes(Date.now() - started)}`)

    const runs = await Promise.allSettled(up.map((shard) => runShard(shard, reportDir)))
    runs.forEach((run, index) => {
      if (run.status === 'fulfilled') results.push(run.value)
      else failed(up[index], run.reason)
    })
    if (budget) {
      budget.started = true
      try {
        await startStack(budget.n, true)
        results.push(await runShard(budget, reportDir))
      } catch (error) {
        failed(budget, error)
      }
    }
  } catch (error) {
    runnerError = error instanceof Error ? error.message : String(error)
    console.error(runnerError)
  } finally {
    // What the shards that ran found is the report, whatever else went wrong; then everything started here stops.
    const merged = mergeResults(results)
    const totalMs = Date.now() - started
    const { ok, text } = summaryText(merged, totalMs, failedStacks, runnerError)
    writeFileSync(
      join(reportDir, 'merged.json'),
      JSON.stringify({ ok, totalMs, failedStacks, runnerError, shards: merged }, null, 2),
    )
    writeFileSync(join(reportDir, 'summary.txt'), `${text}\n`)
    console.log(`\n${text}\nReport: ${reportDir}`)
    if (args.includes('--record-durations')) recordDurations(merged.filter((shard) => shard.shard <= shards.length))
    exitCode = ok ? 0 : 1
    stopStacks()
  }
  process.exit(exitCode)
}

if (import.meta.main) void main()
