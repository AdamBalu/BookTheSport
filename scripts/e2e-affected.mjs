#!/usr/bin/env node
//
// The Playwright specs a change affects, from the reviewable map e2e/spec-map.json.
//
//   node scripts/e2e-affected.mjs [--base origin/main] [--run] [--json]
//   node scripts/e2e-affected.mjs --check     every spec is in the map and every mapped path exists (e2e verify)
//
// A changed spec selects itself; a mapped path selects its specs; a foundation selects the smoke set; an ignored path
// selects nothing; any other file selects the smoke set and prints a warning, so the map gets the missing line.
// --run runs the selection with the environment of the current shell (source a stack's env.sh first).

import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const E2E = join(ROOT, 'e2e')
const SPEC_DIR = join(E2E, 'web', 'specs')
const SPEC_PATH = /^e2e\/web\/specs\/([^/]+\.spec\.ts)$/

export const readMap = () => JSON.parse(readFileSync(join(E2E, 'spec-map.json'), 'utf8'))

// "**" crosses directories, "*" stays inside one.
const GLOB_PART = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*' }

export const globToRegExp = (glob) =>
  new RegExp(
    `^${glob
      .split(/(\*\*\/|\*\*|\*)/)
      .map((part) => GLOB_PART[part] ?? part.replace(/[.+^${}()|[\]\\]/g, '\\$&'))
      .join('')}$`,
  )

const matchesAny = (path, globs) => globs.some((glob) => globToRegExp(glob).test(path))

export const selectSpecs = (changedFiles, map) => {
  const selected = new Set()
  const unmapped = []
  let foundationsChanged = false
  for (const file of changedFiles) {
    const ownSpec = SPEC_PATH.exec(file)?.[1]
    if (ownSpec) {
      selected.add(ownSpec)
      continue
    }
    const byPath = Object.entries(map.specs).filter(([, paths]) => matchesAny(file, paths))
    for (const [spec] of byPath) selected.add(spec)
    if (matchesAny(file, map.foundations)) foundationsChanged = true
    else if (byPath.length === 0 && !matchesAny(file, map.ignored)) unmapped.push(file)
  }
  const smoke = foundationsChanged || unmapped.length > 0
  if (smoke) for (const spec of map.smoke) selected.add(spec)
  return { specs: [...selected].sort(), smoke, unmapped }
}

const git = (...args) => {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`)
  return result.stdout.split('\n').filter(Boolean)
}

// Everything that differs from where this branch left the base: commits, staged and unstaged edits, new files.
const changedSince = (base) => {
  const [mergeBase] = git('merge-base', base, 'HEAD')
  return [...new Set([...git('diff', '--name-only', mergeBase), ...git('ls-files', '--others', '--exclude-standard')])]
}

export const findMapProblems = (map, specFiles, repoFiles) => {
  const problems = []
  const listed = Object.keys(map.specs)
  const missing = (where, spec) => {
    if (!specFiles.includes(spec)) problems.push(`"${where}" lists ${spec}, which does not exist`)
  }
  for (const spec of specFiles) if (!listed.includes(spec)) problems.push(`${spec} is not in "specs"`)
  for (const spec of listed) missing('specs', spec)
  for (const spec of map.smoke) missing('smoke', spec)
  const grouped = map.sameShard.flatMap((group) => group.specs)
  for (const spec of grouped) missing('sameShard', spec)
  if (new Set(grouped).size !== grouped.length) problems.push('"sameShard" lists a spec twice')
  for (const glob of new Set([...map.foundations, ...Object.values(map.specs).flat()])) {
    const regExp = globToRegExp(glob)
    if (!repoFiles.some((file) => regExp.test(file))) problems.push(`${glob} matches no file in the repository`)
  }
  return problems
}

const specFiles = () => readdirSync(SPEC_DIR).filter((file) => file.endsWith('.spec.ts'))

const check = () => {
  const repoFiles = [...git('ls-files'), ...git('ls-files', '--others', '--exclude-standard')]
  const problems = findMapProblems(readMap(), specFiles(), repoFiles)
  for (const problem of problems) console.error(`spec-map: ${problem}`)
  if (problems.length > 0) process.exit(1)
  console.log(`spec-map: ${String(specFiles().length)} specs listed, every mapped path exists`)
}

const main = () => {
  const args = process.argv.slice(2)
  if (args.includes('--check')) {
    check()
    return
  }
  const baseIndex = args.indexOf('--base')
  const base = baseIndex >= 0 ? args[baseIndex + 1] : 'origin/main'
  const changed = changedSince(base)
  const result = selectSpecs(changed, readMap())
  if (args.includes('--json')) {
    console.log(JSON.stringify({ base, changed, ...result }, null, 2))
  } else {
    console.log(`${String(changed.length)} changed files against ${base}.`)
    if (result.smoke) console.log('The smoke set is included: a shared foundation or an unmapped file changed.')
    for (const file of result.unmapped) console.warn(`WARNING: ${file} is not in e2e/spec-map.json: add it.`)
    console.log(result.specs.length > 0 ? result.specs.join('\n') : 'No spec is affected.')
  }
  if (args.includes('--run') && result.specs.length > 0) {
    const cli = join(E2E, 'node_modules', '@playwright', 'test', 'cli.js')
    const run = spawnSync(process.execPath, [cli, 'test', ...result.specs], {
      cwd: E2E,
      stdio: 'inherit',
    })
    process.exit(run.status ?? 1)
  }
}

if (import.meta.main) main()
