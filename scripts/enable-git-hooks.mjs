#!/usr/bin/env node
//
// Activates this repository's committed git hooks (commit-msg: conventional
// commits; pre-commit: static analysis) by pointing core.hooksPath at .githooks. core.hooksPath is local git config and does not
// travel with a clone, so something has to set it per checkout -- this script
// is that something.
//
// Called from: package.json "prepare" (api/, web/, mobile/), the agent-stack
// SessionStart hook, and /setup-project.
//
// Idempotent, silent when there is nothing to do, and never fails a build:
// it exits 0 even outside a git repository.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const HOOKS_PATH = '.githooks';

const git = (args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();

let root;
try {
  root = git(['rev-parse', '--show-toplevel']);
} catch {
  // Not a git repository -- build container, source tarball. Nothing to do.
  process.exit(0);
}

// Only ever act in a repo that carries the committed hook. This is what keeps
// the script from imposing config on unrelated repositories.
if (!existsSync(join(root, HOOKS_PATH, 'commit-msg'))) {
  process.exit(0);
}

let current = '';
try {
  current = git(['config', '--local', '--get', 'core.hooksPath']);
} catch {
  current = ''; // unset -- git exits non-zero
}

if (current === HOOKS_PATH) {
  process.exit(0); // already active, stay quiet
}

if (current !== '') {
  console.error(
    `enable-git-hooks: core.hooksPath is set to "${current}" -- leaving it alone. ` +
      `To use this project's commit-msg hook: git config core.hooksPath ${HOOKS_PATH}`,
  );
  process.exit(0);
}

try {
  git(['config', '--local', 'core.hooksPath', HOOKS_PATH]);
} catch {
  console.error(
    `enable-git-hooks: failed to set core.hooksPath -- leaving it alone. ` +
      `To use this project's commit-msg hook: git config core.hooksPath ${HOOKS_PATH}`,
  );
  process.exit(0);
}

console.log(
  `enable-git-hooks: enabled the conventional-commits hook (core.hooksPath=${HOOKS_PATH})`,
);
