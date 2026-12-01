import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { validatePolicy, loadPolicy, agentAccess, canEdit, isProjectConfigEdit, policyPaths, canonicalTarget, exceedsAccess, intersectAccess, opencodeDataDirs, findOpencodeWorktree } from '../policy.mjs';

const policy = { schemaVersion: 1, scratchRoot: '/tmp/opencode/sandbox', agents: {
  build: { profile: 'workspace-write', shell: true, escape: 'ask' },
  plan: { profile: 'planner', shell: true, escape: 'deny' },
  'alice/reviewer': { profile: 'read-only', shell: true, escape: 'deny' },
  'strict/reviewer': { profile: 'read-only', shell: false, escape: 'deny' },
} };

test('capabilities follow declared profiles instead of special agent names', () => {
  const p = validatePolicy(policy);
  const reviewer = agentAccess(p, 'alice/reviewer');
  assert.equal(reviewer.profile, 'read-only'); assert.equal(reviewer.escape, 'deny');
  assert.equal(agentAccess(p, 'strict/reviewer').shell, false);
  const unknown = agentAccess(p, 'unregistered');
  assert.equal(unknown.profile, 'read-only'); assert.equal(unknown.shell, false); assert.equal(unknown.escape, 'deny');
});

test('planner edit access is restricted to planning roots and scratch', () => {
  const p = agentAccess(validatePolicy(policy), 'plan');
  const scope = { workspace: '/work/project', scratch: '/tmp/scratch/project' };
  assert.equal(canEdit(p, '/work/project/docs/superpowers/plans/one.md', scope), true);
  assert.equal(canEdit(p, '/work/project/docs/superpowers/specs/one.md', scope), true);
  assert.equal(canEdit(p, '/tmp/scratch/project/note.md', scope), true);
  for (const file of ['/work/project/src/main.js', '/work/project/docs/superpowers/plans-other/a', '/etc/file', '/tmp/scratch/other/a']) {
    assert.equal(canEdit(p, file, scope), false, file);
  }
  assert.equal(canEdit(agentAccess(validatePolicy(policy), 'alice/reviewer'), '/work/project/src/main.js', scope), false);
});

test('invalid or overly broad planning paths cannot grant workspace access', () => {
  for (const root of ['.', '..', '../src', '/etc', 'docs/../src', '.git/plans', '.opencode/plans', '']) {
    assert.throws(() => validatePolicy({ ...policy, agents: { plan: { profile: 'planner', planningRoots: [root] } } }), /planning/i);
  }
});

test('trusted policy must be a private owned regular file and must exist', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-policy-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'policy.json');
  assert.throws(() => loadPolicy(file), /policy.*missing|setup/i);
  fs.writeFileSync(file, JSON.stringify(policy), { mode: 0o600 });
  assert.equal(agentAccess(loadPolicy(file), 'build').profile, 'workspace-write');
  const alias = path.join(root, 'alias'); fs.symlinkSync(file, alias);
  assert.throws(() => loadPolicy(alias), /policy/i);
  fs.chmodSync(file, 0o666); assert.throws(() => loadPolicy(file), /policy/i);
});

test('paths adapt to the invoking user and XDG settings', () => {
  assert.equal(policyPaths('/home/friend', {}).policy, '/home/friend/.config/opencode-kit/policy.json');
  assert.equal(policyPaths('/home/friend', { XDG_CONFIG_HOME: '/settings' }).policy, '/settings/opencode-kit/policy.json');
});

test('missing targets behind symlinks resolve to their actual destination', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-canonical-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'project'));
  fs.symlinkSync('../outside/missing', path.join(root, 'project/alias'));
  assert.equal(canonicalTarget(path.join(root, 'project/alias')), path.join(root, 'outside/missing'));
  assert.equal(canonicalTarget(path.join(root, 'project/alias/child')), path.join(root, 'outside/missing/child'));
  fs.symlinkSync('loop', path.join(root, 'loop'));
  assert.throws(() => canonicalTarget(path.join(root, 'loop')), /symlink|loop/i);
  assert.equal(canonicalTarget(path.join(root, 'project/new/file')), path.join(root, 'project/new/file'));
});

test('isProjectConfigEdit distinguishes project config/agent paths from Git metadata and ordinary files', () => {
  const ws = '/work/project';
  for (const file of [
    '/work/project/opencode.json',
    '/work/project/sub/opencode.jsonc',
    '/work/project/.opencode/agent.md',
    '/work/project/.agents/reviewer.md',
    '/work/project/.claude/settings.json',
    '/work/project/.mcp.json',
  ]) assert.equal(isProjectConfigEdit(file, ws), true, file);
  for (const file of [
    '/work/project/.git/config',
    '/work/project/.git/hooks/pre-commit',
    '/work/project/.claude/.git/HEAD',
    '/work/project/src/main.js',
    '/other/opencode.json',
  ]) assert.equal(isProjectConfigEdit(file, ws), false, file);
});

test('exceedsAccess and intersectAccess enforce monotonic privilege ceilings', () => {
  const writer = { profile: 'workspace-write', shell: true, escape: 'ask', planningRoots: [] };
  const planner = { profile: 'planner', shell: true, escape: 'deny', planningRoots: ['docs/superpowers/plans', 'docs/superpowers/specs'] };
  const narrowPlanner = { profile: 'planner', shell: true, escape: 'deny', planningRoots: ['docs/superpowers/plans'] };
  const reader = { profile: 'read-only', shell: true, escape: 'deny', planningRoots: [] };
  const testEng = { profile: 'read-only', shell: true, escape: 'ask', planningRoots: [] };

  assert.equal(exceedsAccess(writer, planner), true);
  assert.equal(exceedsAccess(writer, reader), true);
  assert.equal(exceedsAccess(planner, reader), true);
  assert.equal(exceedsAccess(testEng, planner), true);
  assert.equal(exceedsAccess(reader, planner), false);
  assert.equal(exceedsAccess(narrowPlanner, planner), false);
  assert.equal(exceedsAccess(planner, narrowPlanner), true);

  assert.deepEqual(intersectAccess(writer, planner), planner);
  assert.deepEqual(intersectAccess(writer, reader), reader);
  assert.deepEqual(intersectAccess(testEng, planner), { profile: 'read-only', shell: true, escape: 'deny', planningRoots: [] });
  assert.deepEqual(intersectAccess(planner, narrowPlanner), narrowPlanner);
});

test('findOpencodeWorktree verifies real git worktrees under opencode dataDir and rejects forged or private ones', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-wt-policy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const dataHome = path.join(root, 'xdg-data');
  const dataDir = path.join(dataHome, 'opencode');
  const repo = path.join(root, 'repo');
  const wt = path.join(dataDir, 'worktree/abc123/sweet-fox');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.dirname(wt), { recursive: true });
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'config', 'user.email', 't@t']);
  execFileSync('git', ['-C', repo, 'config', 'user.name', 't']);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hi\n');
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'init']);
  execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '--detach', wt]);

  const env = { XDG_DATA_HOME: dataHome };
  assert.ok(opencodeDataDirs(home, env).includes(fs.realpathSync(dataDir)));
  const found = findOpencodeWorktree(wt, home, env);
  assert.ok(found);
  assert.equal(found.root, fs.realpathSync(wt));
  assert.equal(found.repoRoot, fs.realpathSync(repo));
  assert.equal(found.dataDir, fs.realpathSync(dataDir));

  const nested = path.join(wt, 'sub/file.txt');
  assert.equal(findOpencodeWorktree(nested, home, env)?.root, fs.realpathSync(wt));

  const emptyDir = path.join(dataDir, 'worktree/abc123/no-git');
  fs.mkdirSync(emptyDir, { recursive: true });
  assert.equal(findOpencodeWorktree(emptyDir, home, env), null);

  const forgedBack = path.join(dataDir, 'worktree/abc123/forged');
  fs.mkdirSync(forgedBack, { recursive: true });
  fs.writeFileSync(path.join(forgedBack, '.git'), `gitdir: ${found.gitdir}\n`);
  assert.equal(findOpencodeWorktree(forgedBack, home, env), null);

  const privRepo = path.join(home, '.ssh/secret-repo');
  const privWt = path.join(dataDir, 'worktree/abc123/priv-wt');
  fs.mkdirSync(privRepo, { recursive: true });
  execFileSync('git', ['init', '-q', privRepo]);
  execFileSync('git', ['-C', privRepo, 'config', 'user.email', 't@t']);
  execFileSync('git', ['-C', privRepo, 'config', 'user.name', 't']);
  fs.writeFileSync(path.join(privRepo, 'k'), 's\n');
  execFileSync('git', ['-C', privRepo, 'add', '.']);
  execFileSync('git', ['-C', privRepo, 'commit', '-q', '-m', 'init']);
  execFileSync('git', ['-C', privRepo, 'worktree', 'add', '-q', '--detach', privWt]);
  assert.equal(findOpencodeWorktree(privWt, home, env), null);
});
