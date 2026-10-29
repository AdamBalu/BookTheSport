#!/usr/bin/env node
//
// jscpd ratchet + frozen-options check (CLAUDE.md "Static analysis doctrine" 4).
//
// For every workspace .jscpd.json:
//   1. the frozen detection options equal the canonical values in FROZEN;
//   2. no key outside FROZEN, `threshold`, `absolute`, `reporters`, `$schema`;
//   3. `threshold` is a number;
//   4. against the base branch, `threshold` did not go up.
//
// Base branch: in CI, the branch named by GITHUB_BASE_REF (GitHub) or
// CI_MERGE_REQUEST_TARGET_BRANCH_NAME (GitLab) -- and origin/<it> must
// resolve, or the check fails: a shallow checkout would otherwise turn the
// ratchet off without a word. Locally (neither variable set): origin/main,
// and the ratchet is skipped with a note when that does not resolve.
//
// Changing a frozen option is an ADR *and* an edit of FROZEN in the same
// commit -- that is the point: the change shows up in review as a change to
// this file, not buried in a workspace config.
//
// Called from scripts/verify.mjs and from CI as a job of its own.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const WORKSPACES = ['api', 'web', 'mobile', 'e2e'];

const FROZEN = {
  minTokens: 50,
  minLines: 5,
  mode: 'strict',
  format: ['typescript', 'tsx', 'javascript'],
  ignore: ['**/node_modules/**', '**/dist/**', '**/coverage/**', '**/generated/**', '**/src/api/**', '**/*.snap'],
  gitignore: true,
};

const ALLOWED = new Set([...Object.keys(FROZEN), 'threshold', 'absolute', 'reporters', '$schema']);

const git = (args) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const resolves = (ref) => {
  try {
    git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
};

const resolveBaseRef = () => {
  const ciBase = process.env.GITHUB_BASE_REF || process.env.CI_MERGE_REQUEST_TARGET_BRANCH_NAME;
  if (ciBase) {
    const ref = `origin/${ciBase}`;
    if (resolves(ref)) return ref;
    console.error(
      `check-jscpd-config: CI names base branch "${ciBase}" but ${ref} does not resolve -- ` +
        `the CI job must fetch the base ref (checkout with fetch-depth: 0, or ` +
        `git fetch --depth=1 origin ${ciBase}:refs/remotes/origin/${ciBase})`,
    );
    process.exit(1);
  }
  return resolves('origin/main') ? 'origin/main' : null;
};

const readBase = (baseRef, path) => {
  try {
    return JSON.parse(git(['show', `${baseRef}:${path}`]));
  } catch {
    return null; // absent on the base branch: a new workspace
  }
};

let root;
try {
  root = git(['rev-parse', '--show-toplevel']);
} catch {
  console.error('check-jscpd-config: not a git repository');
  process.exit(1);
}

const baseRef = resolveBaseRef();
if (baseRef === null) {
  console.log('check-jscpd-config: no base ref resolvable (no origin/main) -- ratchet check skipped');
}

const failures = [];
let checked = 0;

for (const ws of WORKSPACES) {
  const rel = `${ws}/.jscpd.json`;
  const abs = join(root, rel);
  if (!existsSync(abs)) continue;
  checked += 1;

  let config;
  try {
    config = JSON.parse(readFileSync(abs, 'utf8'));
  } catch (error) {
    failures.push(`${rel}: not valid JSON (${error instanceof Error ? error.message : String(error)})`);
    continue;
  }

  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    failures.push(`${rel}: must be a JSON object`);
    continue;
  }

  for (const key of Object.keys(config)) {
    if (!ALLOWED.has(key)) {
      failures.push(`${rel}: "${key}" is not an allowed key (frozen options, threshold, absolute, reporters, $schema)`);
    }
  }

  for (const [key, canonical] of Object.entries(FROZEN)) {
    if (!sameJson(config[key], canonical)) {
      failures.push(
        `${rel}: "${key}" is ${JSON.stringify(config[key])}, frozen value is ${JSON.stringify(canonical)}`,
      );
    }
  }

  if (typeof config.threshold !== 'number') {
    failures.push(`${rel}: "threshold" must be a number, got ${JSON.stringify(config.threshold)}`);
    continue;
  }

  if (baseRef !== null) {
    const base = readBase(baseRef, rel);
    if (base !== null && typeof base.threshold === 'number' && config.threshold > base.threshold) {
      failures.push(
        `${rel}: "threshold" rose from ${base.threshold} (${baseRef}) to ${config.threshold} -- the ratchet only goes down`,
      );
    }
  }
}

if (failures.length > 0) {
  console.error('check-jscpd-config: FAILED');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

const suffix = baseRef === null ? '' : `, base ${baseRef}`;
console.log(`check-jscpd-config: OK (${checked} workspace config${checked === 1 ? '' : 's'}${suffix})`);
