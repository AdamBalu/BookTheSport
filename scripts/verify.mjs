#!/usr/bin/env node
//
// The one gate: the jscpd ratchet check, then `npm run verify` in every
// workspace. Same command locally and in CI (CLAUDE.md "Static analysis
// doctrine" 1).
//
// Runs every workspace even after a failure and exits 1 if anything failed,
// so one run reports everything. A workspace package.json without a
// `verify` script is a failure: every workspace carries the gate.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKSPACES = ['api', 'web', 'mobile', 'e2e'];

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const results = [];

// `shell` is needed only for `npm` on Windows (npm.cmd cannot be spawned
// directly). Never use it for node: an absolute execPath such as
// "C:\Program Files\nodejs\node.exe" would be split on the space by cmd.exe.
const run = (label, command, args, cwd, { shell = false } = {}) => {
  console.log(`\n=== verify: ${label} ===`);
  const { status, error } = spawnSync(command, args, { cwd, stdio: 'inherit', shell });
  const ok = status === 0 && !error;
  if (error) console.error(`verify: ${label}: ${error.message}`);
  results.push({ label, ok });
};

run('check-jscpd-config', process.execPath, [join(root, 'scripts', 'check-jscpd-config.mjs')], root);
run(
  'scripts-lint',
  process.execPath,
  [
    join(root, 'e2e', 'node_modules', 'eslint', 'bin', 'eslint.js'),
    '--config',
    join(root, 'e2e', 'eslint.scripts.config.mjs'),
    'scripts/test-stack.mjs',
    'scripts/e2e-affected.mjs',
    'scripts/e2e-parallel.mjs',
    'scripts/test-tools.test.mjs',
    'scripts/stack-exit-log.mjs',
  ],
  root,
);
run('scripts-test', process.execPath, ['--test', join(root, 'scripts', 'test-tools.test.mjs')], root);

let found = 0;
for (const ws of WORKSPACES) {
  const pkgPath = join(root, ws, 'package.json');
  if (!existsSync(pkgPath)) continue;
  found += 1;
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  } catch (error) {
    console.error(`verify: ${ws}/package.json is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
    results.push({ label: ws, ok: false });
    continue;
  }
  if (!pkg.scripts || !pkg.scripts.verify) {
    console.error(
      `verify: ${ws}/package.json has no "verify" script -- add the static-analysis scripts (CLAUDE.md "Static analysis doctrine")`,
    );
    results.push({ label: ws, ok: false });
    continue;
  }
  run(ws, 'npm', ['run', 'verify'], join(root, ws), { shell: process.platform === 'win32' });
}

if (found === 0) console.log('verify: no workspace found (no api/web/mobile/e2e package.json)');

console.log('\n=== verify: summary ===');
for (const { label, ok } of results) console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${label}`);

process.exit(results.every((result) => result.ok) ? 0 : 1);
