import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { supportedPlatform } from '../cli.mjs';
import { policyPaths } from '../policy.mjs';
import { planInstall, applyPlan } from '../kit/install.mjs';
import { doctor } from '../kit/doctor.mjs';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-cli-')); t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: home + '/.config', XDG_DATA_HOME: home + '/.local/share', OPENCODE_CONFIG_DIR: home + '/.config/opencode' };
  return { home, env, run: (...args) => spawnSync(process.execPath, [root + '/cli.mjs', ...args], { env, encoding: 'utf8', timeout: 15000 }) };
}
test('dry-run changes no config; selected agent pack installs, lists, updates and removes', t => {
  const { home, run } = fixture(t);
  let r = run('init', '--agents', 'deniz', '--dry-run'); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Preview|preview/);
  assert.equal(fs.existsSync(home + '/.config/opencode/opencode.json'), false);
  r = run('init', '--agents', 'deniz', '--apply'); assert.equal(r.status, 0, r.stderr);
  let config = JSON.parse(fs.readFileSync(home + '/.config/opencode/opencode.json'));
  assert.ok(config.agents['deniz/build']); assert.equal(config.experimental.todo, true); assert.ok(!config.plugins);
  for (const id of ['plan', 'explore', 'code-reviewer', 'debugger', 'test-engineer']) {
    for (const action of ['edit', 'shell', 'execute', 'subagent', 'opencode_worktree_create']) {
      assert.ok(config.agents['deniz/' + id].permissions.some(r => r.action === action && r.resource === '*' && r.effect === 'deny'));
    }
  }
  assert.ok(!config.agents['deniz/build'].permissions?.some(r => r.action === 'shell' && r.effect === 'deny'));
  assert.match(run('list').stdout, /agents:deniz/);
  r = run('update', '--apply'); assert.equal(r.status, 0, r.stderr);
  r = run('remove', 'agents:deniz', '--apply'); assert.equal(r.status, 0, r.stderr);
  config = JSON.parse(fs.readFileSync(home + '/.config/opencode/opencode.json')); assert.ok(!config.agents?.['deniz/build']);
});
test('noninteractive conflicts require explicit choices rather than overwriting', t => {
  const { home, run } = fixture(t); const directory = home + '/.config/opencode'; fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(directory + '/opencode.json', JSON.stringify({ default_agent: 'mine' }));
  const r = run('init', '--agents', 'deniz', '--apply'); assert.notEqual(r.status, 0); assert.match(r.stderr, /conflict/i);
  assert.equal(JSON.parse(fs.readFileSync(directory + '/opencode.json')).default_agent, 'mine');
});
test('doctor reports component scope without changing settings and platform support is explicit', t => {
  const { home, run } = fixture(t); const r = run('doctor'); assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /not installed|not selected/i); assert.equal(fs.existsSync(home + '/.config/opencode/opencode.json'), false);
  assert.equal(supportedPlatform('linux', 'x64'), true); assert.equal(supportedPlatform('darwin', 'x64'), false); assert.equal(supportedPlatform('linux', 'arm64'), false);
});
test('interactive menu accepts option-based component and apply choices', t => {
  const { home, env } = fixture(t);
  const r = spawnSync(process.execPath, [root + '/cli.mjs', 'init', '--interactive'], { env, encoding: 'utf8', input: '3\n1\n2\n', timeout: 15000 });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Choose components/);
  assert.ok(fs.existsSync(home + '/.config/opencode/opencode.json'), r.stdout);
});

test('Ponytail-only CLI supports preview, apply, list, update and removal',t=>{
 const {home,run}=fixture(t);
 let r=run('init','--ponytail','--dry-run');assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/ponytail/);
 assert.equal(fs.existsSync(home+'/.config/opencode/opencode.json'),false);
 r=run('init','--ponytail','--apply');assert.equal(r.status,0,r.stderr);
 assert.match(run('list').stdout,/ponytail 5.3.3/);
 assert.match(run('doctor').stdout,/PASS Ponytail skills/);
 r=run('update','ponytail','--apply');assert.equal(r.status,0,r.stderr);
 r=run('remove','ponytail','--apply');assert.equal(r.status,0,r.stderr);
 assert.equal(run('list').stdout.trim(),'No kit components installed');
});

test('usage-only CLI supports preview, apply, doctor, update and removal without bubblewrap',t=>{
 const {home,env,run}=fixture(t);const bin=home+'/bin';fs.mkdirSync(bin);
 fs.writeFileSync(bin+'/opencode','#!/bin/sh\necho "opencode v2.2.4"\n',{mode:0o700});env.PATH=bin+':'+env.PATH;
 let r=run('init','--usage','--dry-run');assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/usage/);
 assert.equal(fs.existsSync(home+'/.config/opencode/opencode.json'),false);
 r=run('init','--usage','--apply');assert.equal(r.status,0,r.stderr);
 assert.match(run('list').stdout,/usage/);assert.match(run('doctor').stdout,/PASS usage dashboard/);
 r=run('update','usage','--apply');assert.equal(r.status,0,r.stderr);
 r=run('remove','usage','--apply');assert.equal(r.status,0,r.stderr);
 assert.equal(run('list').stdout.trim(),'No kit components installed');
});

test('unsupported OpenCode permits previews and removal without changing surviving runtime paths', t => {
  const { home, env, run } = fixture(t);
  const bin = home + '/bin';
  fs.mkdirSync(bin);
  const setVersion = version => fs.writeFileSync(bin + '/opencode', '#!/bin/sh\necho ' + version + '\n', { mode: 0o700 });
  env.PATH = bin + ':' + env.PATH;
  setVersion('2.3.2');
  let r = run('init', '--usage', '--ponytail', '--apply');
  assert.equal(r.status, 0, r.stderr);
  const file = home + '/.config/opencode/opencode.json';
  const config = JSON.parse(fs.readFileSync(file));
  setVersion('99.0.0');
  for (const args of [['update'], ['remove', 'ponytail'], ['init', '--sandbox']]) {
    r = run(...args, '--dry-run');
    assert.equal(r.status, 0, r.stderr);
  }
  r = run('update', '--apply');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /found 99\.0\.0/);
  r = run('remove', 'ponytail', '--apply');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).plugins, config.plugins);
  r = run('remove', 'usage', '--apply');
  assert.equal(r.status, 0, r.stderr);
  assert.match(run('recover').stdout, /Recovery complete/);
});

test('doctor reports stale scratch locks as self-recovering and fails on unsafe scratch permissions', async t => {
  const { home } = fixture(t);
  const paths = policyPaths(home, { XDG_CONFIG_HOME: home + '/.config', XDG_DATA_HOME: home + '/.local/share', OPENCODE_CONFIG_DIR: home + '/.config/opencode' });
  const scratchRoot = path.join(home, 'scratch');
  applyPlan(planInstall(paths, { sandbox: true, scratchRoot }));
  fs.mkdirSync(scratchRoot, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(scratchRoot, 'deadbeef01234567.coord.lock'), JSON.stringify({ pid: 99999999, createdAt: 1 }), { mode: 0o600 });
  let checks = await doctor(paths, { execute: false });
  const stale = checks.find(c => c.name === 'scratch and locks');
  assert.ok(stale, JSON.stringify(checks));
  assert.equal(stale.okay, true, stale.detail);
  assert.match(stale.detail, /stale lock/i);
  fs.chmodSync(scratchRoot, 0o777);
  checks = await doctor(paths, { execute: false });
  const unsafe = checks.find(c => c.name === 'scratch and locks');
  assert.equal(unsafe.okay, false, unsafe.detail);
});

test('claude-skill CLI supports preview, apply, list, doctor, update, removal and oc-run flag guards', t => {
  const { home, env, run } = fixture(t);
  let r = run('init', '--claude-skill', '--dry-run');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /claude-skill/);
  assert.equal(fs.existsSync(home + '/.claude/skills/opencode-subagent'), false);
  assert.equal(fs.existsSync(home + '/.config/opencode/opencode.json'), false);

  r = run('init', '--claude-skill', '--apply');
  assert.equal(r.status, 0, r.stderr);
  const runner = home + '/.claude/skills/opencode-subagent/scripts/oc-run';
  assert.ok(fs.existsSync(runner));
  assert.match(run('list').stdout, /claude-skill/);
  r = run('doctor');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /PASS Claude Code skill/);

  for (const forbidden of ['--auto', '--format', '--archived', '--title']) {
    const check = spawnSync(runner, [forbidden, 'hi'], { env, encoding: 'utf8', timeout: 5000 });
    assert.equal(check.status, 2, `${forbidden}: ${check.stderr}`);
  }

  r = run('update', 'claude-skill', '--apply');
  assert.equal(r.status, 0, r.stderr);
  r = run('remove', 'claude-skill', '--apply');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(home + '/.claude/skills/opencode-subagent'), false);
  assert.equal(run('list').stdout.trim(), 'No kit components installed');

  // Interactive option 7 installs claude-skill as well.
  const menu = spawnSync(process.execPath, [root + '/cli.mjs', 'init', '--interactive'], { env, encoding: 'utf8', input: '7\n1\n2\n', timeout: 15000 });
  assert.equal(menu.status, 0, menu.stderr);
  assert.ok(fs.existsSync(runner));
});
test('auto sets, shows and turns off the reviewer model in the private kit config', t => {
  const { home, run } = fixture(t); const file = home + '/.config/opencode-kit/auto-mode.json';
  assert.match(run('auto').stdout, /Auto mode off/);
  let r = run('auto', 'opencode/deepseek-v4.1-flash-free', 'opencode-go/iceman-contributor-free'); assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1\. opencode\/deepseek-v4\.1-flash-free\n  2\. opencode-go\/iceman-contributor-free/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).models, ['opencode/deepseek-v4.1-flash-free', 'opencode-go/iceman-contributor-free']);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  r = run('auto', 'opencode/ok', 'not-a-model'); assert.notEqual(r.status, 0); assert.match(r.stderr, /provider\/model/);
  assert.match(run('auto').stdout, /1\. opencode\/deepseek-v4\.1-flash-free/, 'a bad list leaves the old one');
  assert.match(run('auto', 'off').stdout, /Auto mode off/); assert.ok(!fs.existsSync(file));
});
