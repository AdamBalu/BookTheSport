import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { findMapProblems, globToRegExp, selectSpecs } from './e2e-affected.mjs'
import { flattenReport, planShards, summaryText } from './e2e-parallel.mjs'
import { addressesOf, linkedWorkspaces, stackDatabase } from './test-stack.mjs'

const MAP = {
  smoke: ['smoke.spec.ts'],
  foundations: ['web/src/auth/**'],
  ignored: ['docs/**', '**/*.md'],
  sameShard: [],
  specs: {
    'smoke.spec.ts': [],
    'a.spec.ts': ['web/src/features/a/**', 'api/src/a/**'],
    'b.spec.ts': ['api/src/a/x.ts'],
  },
}

test('globs: ** crosses directories, * stays in one', () => {
  assert.ok(globToRegExp('api/src/a/**').test('api/src/a/b/c.ts'))
  assert.ok(globToRegExp('**/*.md').test('README.md'))
  assert.ok(globToRegExp('**/*.md').test('a/b/README.md'))
  assert.ok(globToRegExp('scripts/*.test.mjs').test('scripts/x.test.mjs'))
  assert.ok(!globToRegExp('scripts/*.test.mjs').test('scripts/sub/x.test.mjs'))
  assert.ok(!globToRegExp('api/src/a/**').test('api/src/ab/c.ts'))
})

test('a mapped path selects its specs and no smoke set', () => {
  assert.deepEqual(selectSpecs(['api/src/a/x.ts'], MAP), {
    specs: ['a.spec.ts', 'b.spec.ts'],
    smoke: false,
    unmapped: [],
  })
})

test('a changed spec selects itself', () => {
  assert.deepEqual(selectSpecs(['e2e/web/specs/b.spec.ts'], MAP).specs, ['b.spec.ts'])
})

test('a foundation selects the smoke set, without a warning', () => {
  assert.deepEqual(selectSpecs(['web/src/auth/x.ts'], MAP), {
    specs: ['smoke.spec.ts'],
    smoke: true,
    unmapped: [],
  })
})

test('an unmapped file selects the smoke set and is named', () => {
  assert.deepEqual(selectSpecs(['api/src/new/x.ts'], MAP), {
    specs: ['smoke.spec.ts'],
    smoke: true,
    unmapped: ['api/src/new/x.ts'],
  })
})

test('an ignored file selects nothing', () => {
  assert.deepEqual(selectSpecs(['docs/x.txt', 'api/README.md'], MAP), {
    specs: [],
    smoke: false,
    unmapped: [],
  })
})

test('the map check names a missing spec, a dead spec and a dead path', () => {
  const problems = findMapProblems(
    MAP,
    ['smoke.spec.ts', 'a.spec.ts', 'c.spec.ts'],
    ['web/src/auth/x.ts', 'api/src/a/x.ts'],
  )
  assert.deepEqual(problems.sort(), [
    '"specs" lists b.spec.ts, which does not exist',
    'c.spec.ts is not in "specs"',
    'web/src/features/a/** matches no file in the repository',
  ])
})

test('shards balance by duration and keep a sameShard group together', () => {
  const durations = { a: 100, b: 90, c: 50, d: 40, e: 30, f: 20 }
  const shards = planShards(Object.keys(durations), durations, [{ specs: ['d', 'e'] }], 2)
  assert.equal(shards.flatMap((shard) => shard.specs).length, 6)
  assert.ok(shards.some((shard) => shard.specs.includes('d') && shard.specs.includes('e')))
  assert.ok(Math.abs(shards[0].ms - shards[1].ms) <= 40)
})

test('a run of fewer specs than shards uses only the shards it needs', () => {
  assert.equal(planShards(['a'], { a: 1 }, [{ specs: ['z', 'y'] }], 4).length, 1)
})

test('a stack that did not start fails the summary, which still has what the others found', () => {
  const shard = {
    shard: 1,
    stack: 41,
    specs: ['a.spec.ts'],
    exitCode: 0,
    wallMs: 1000,
    log: 'shard-1.log',
    reportMissing: false,
    stackDied: null,
    restarts: [],
    passed: 3,
    failed: 0,
    flaky: 0,
    skipped: 0,
    tests: [],
  }
  assert.equal(summaryText([shard], 1000).ok, true)
  const { ok, text } = summaryText([shard], 1000, [{ n: 45, shard: 5, message: 'Stack 45 did not start: boom' }])
  assert.equal(ok, false)
  assert.match(text, /3 passed/)
  assert.match(text, /shard 5 did not run, stack 45 failed: Stack 45 did not start: boom/)
  assert.equal(summaryText([], 1000, [], 'prepare failed').ok, false)
  assert.match(summaryText([], 1000, [], 'prepare failed').text, /The run stopped early: prepare failed/)
})

test('the report is flattened with file names and the first error line', () => {
  const report = {
    suites: [
      {
        file: 'x.spec.ts',
        specs: [],
        suites: [
          {
            specs: [
              {
                title: 't',
                line: 3,
                file: 'web\\specs\\x.spec.ts',
                tests: [
                  {
                    status: 'unexpected',
                    results: [{ duration: 5, errors: [{ message: 'boom\nmore' }] }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  }
  assert.deepEqual(flattenReport(report), [
    {
      file: 'x.spec.ts',
      line: 3,
      title: 't',
      status: 'unexpected',
      ms: 5,
      error: 'boom',
    },
  ])
})

test('stack names stay away from the live copy and the dev database', () => {
  assert.equal(stackDatabase(7), 'bts_stack_7')
  assert.deepEqual(addressesOf(7), {
    apiPort: 8307,
    fakeComgatePort: 8607,
    webAddress: '127.77.0.7',
    webPort: 5173,
  })
  for (let n = 1; n <= 199; n += 1) assert.ok(![4173, 8113, 8114, 8115].includes(addressesOf(n).apiPort))
  assert.throws(() => addressesOf(0))
  assert.throws(() => addressesOf(200))
})

test('a worktree links mobile/node_modules only when the checkout has a mobile workspace', () => {
  const root = mkdtempSync(join(tmpdir(), 'bts-linked-'))
  try {
    assert.deepEqual(linkedWorkspaces(root), ['api', 'web', 'e2e'])
    mkdirSync(join(root, 'mobile'))
    writeFileSync(join(root, 'mobile', 'package.json'), '{}')
    assert.deepEqual(linkedWorkspaces(root), ['api', 'web', 'e2e', 'mobile'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
