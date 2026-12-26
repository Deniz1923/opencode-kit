import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ocRun = path.join(root, 'integrations/claude-subagent/scripts/oc-run');
// Recorded from a real OpenCode 2.4.3 `run -w --agent worker` (home path anonymised).
const recorded = path.join(root, 'test/fixtures/oc-run-worker.jsonl');
const hasJq = spawnSync('jq', ['--version']).status === 0;

// A fake `opencode` on PATH: `api` calls are logged, `run` replays OC_FAKE_OUTPUT or hangs.
const FAKE = `#!/usr/bin/env bash
if [ "$1" = api ]; then echo "$*" >> "$OC_FAKE_DIR/api.log"; exit 0; fi
echo "$*" >> "$OC_FAKE_DIR/run.log"
if [ "$OC_FAKE_MODE" = hang ]; then echo '{"type":"step_start","sessionID":"ses_hang","part":{}}'; exec sleep 30; fi
if [ -n "$OC_FAKE_FAIL" ] && [[ "$*" =~ $OC_FAKE_FAIL ]]; then cat "$OC_FAKE_DIR/fail.jsonl"; exit 1; fi
cat "$OC_FAKE_OUTPUT"; exit "\${OC_FAKE_EXIT:-0}"
`;
function setup(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-run-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(dir + '/bin'); fs.mkdirSync(dir + '/tmp');
  fs.writeFileSync(dir + '/bin/opencode', FAKE, { mode: 0o755 });
  const env = { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, TMPDIR: dir + '/tmp', XDG_CONFIG_HOME: dir + '/config', OC_FAKE_DIR: dir, OC_FAKE_OUTPUT: recorded, ...extra };
  const run = (...args) => spawnSync(ocRun, args, { env, encoding: 'utf8', timeout: 20000 });
  const read = name => fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), 'utf8') : '';
  return { dir, env, run, read };
}

test('oc-run prints only the final answer and reports refusals, worktree and token totals', { skip: !hasJq && 'jq missing' }, t => {
  const { dir, run, read } = setup(t);
  const r = run('--agent', 'worker', '-m', 'm/x', 'brief');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'DONE\n'); // the earlier "Starting." step is not the answer
  assert.match(r.stderr, /\[oc-run\] REFUSED: .*external_directory \(\/etc\/\*\); auto-rejecting/);
  assert.match(r.stderr, /\[oc-run\] tool error: read \{"path":"\/etc\/os-release"\}: This non-interactive run cannot ask/);
  assert.match(r.stderr, /\[oc-run\] worktree: \/home\/user\/\.local\/share\/opencode\/worktree\/246b71\/gentle-pixel \(remove when done\)/);
  assert.match(r.stderr, /\[oc-run\] session=ses_dcdf7c290ffeEU8DUs7z5ts7Y8 steps=4 tokens in=5247 cache_read=14464 out=187/);
  assert.doesNotMatch(r.stderr, /\x1b\[|\[oc-run\] stderr:/); // ANSI stripped, no unclassified lines
  assert.equal(read('run.log').trim(), 'run --archived --title subagent --format json --agent worker -m m/x brief');
  assert.deepEqual(fs.readdirSync(dir + '/tmp'), []); // log removed on success
});

test('oc-run honours OC_TITLE', { skip: !hasJq && 'jq missing' }, t => {
  const { run, read } = setup(t, { OC_TITLE: 'review-1' });
  assert.equal(run('--agent', 'explore', 'x').status, 0);
  assert.match(read('run.log'), /--title review-1 /);
});

test('oc-run refuses --auto and flags it manages without starting opencode', t => {
  const { run, read } = setup(t);
  for (const flag of ['--auto', '--format', '--format=default', '--archived', '--title', '--title=x']) {
    const r = run('--agent', 'worker', flag, 'brief');
    assert.equal(r.status, 2, flag); assert.match(r.stderr, /oc-run: /);
  }
  assert.equal(read('run.log'), '');
});

test('oc-run warns when there is no final answer and keeps the log on failure', { skip: !hasJq && 'jq missing' }, t => {
  const { dir } = setup(t);
  const output = path.join(dir, 'error.jsonl');
  fs.writeFileSync(output, '{"type":"error","sessionID":"ses_err","error":{"type":"provider.no-route","message":"Model unavailable: m/x"}}\n');
  const r = setup(t, { OC_FAKE_OUTPUT: output, OC_FAKE_EXIT: '1' }).run('--agent', 'explore', '-m', 'm/x', 'hi');
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /\[oc-run\] WARNING: no final answer/);
  assert.match(r.stderr, /\[oc-run\] error: .*Model unavailable: m\/x/);
  assert.match(r.stderr, /session=ses_err steps=0 tokens in=0 cache_read=0 out=0/);
  const log = r.stderr.match(/log=(\S+)/)[1];
  assert.ok(fs.existsSync(log));
});

test('oc-run interrupts the server-side session and stops the client on SIGTERM', { skip: !hasJq && 'jq missing' }, async t => {
  const { dir, env, read } = setup(t, { OC_FAKE_MODE: 'hang' });
  const child = spawn(ocRun, ['--agent', 'explore', 'x'], { env });
  let stderr = ''; child.stderr.on('data', d => { stderr += d; });
  const tmp = dir + '/tmp', started = Date.now();
  // Wait until the session ID has reached oc-run's log, as it would after the first event.
  while (!fs.readdirSync(tmp).some(f => fs.readFileSync(path.join(tmp, f), 'utf8').includes('ses_hang'))) {
    assert.ok(Date.now() - started < 10000, 'fake opencode never started'); await new Promise(r => setTimeout(r, 50));
  }
  child.kill('SIGTERM');
  const code = await new Promise(r => child.on('exit', c => r(c)));
  assert.equal(code, 143);
  assert.ok(Date.now() - started < 10000, 'oc-run waited for the hung client instead of killing it');
  assert.match(read('api.log'), /^api POST \/api\/session\/ses_hang\/interrupt --data \{\}$/m);
  assert.match(stderr, /\[oc-run\] interrupted session=ses_hang/);
});

test('oc-run stops on a failed model instead of switching, even with an auto mode list', { skip: !hasJq && 'jq missing' }, t => {
  const { dir, run, read } = setup(t, { OC_FAKE_FAIL: 'free/a' });
  fs.mkdirSync(dir + '/config/opencode-kit', { recursive: true });
  fs.writeFileSync(dir + '/config/opencode-kit/auto-mode.json', JSON.stringify({ models: ['free/a', 'go/b'] }));
  fs.writeFileSync(dir + '/fail.jsonl', '{"type":"error","sessionID":"ses_f","error":{"type":"provider.free-limit","message":"Free usage limit reached"}}\n');
  const r = run('--agent', 'worker', '-m', 'free/a', 'brief');
  assert.equal(r.status, 1); assert.equal(r.stdout, '');
  assert.match(r.stderr, /\[oc-run\] error: .*Free usage limit reached/);
  assert.equal(read('run.log').trim().split('\n').length, 1);
});

test('oc-run stops at the timeout and says how to resume', { skip: !hasJq && 'jq missing' }, t => {
  const { run, read } = setup(t, { OC_FAKE_MODE: 'hang' });
  const r = run('--timeout', '1', '--agent', 'explore', 'x');
  assert.equal(r.status, 143);
  assert.match(r.stderr, /session=ses_hang steps=0/);
  assert.match(r.stderr, /timed out after 1s: .*resume with -s ses_hang/);
  assert.match(read('api.log'), /ses_hang\/interrupt/);
  assert.equal(run('--timeout=15m', 'x').status, 2);
});

test('oc-run reports a reached step cap, and a project cap overrides the global one', { skip: !hasJq && 'jq missing' }, t => {
  const { dir, run, read } = setup(t); // the recorded run has 4 steps
  const cap = (folder, steps) => { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(folder + '/opencode.json', JSON.stringify({ agents: { worker: { steps } } })); };
  cap(dir + '/config/opencode', 4); fs.mkdirSync(dir + '/project');
  const go = () => run('--dir', dir + '/project', '--agent', 'worker', 'x');
  let r = go(); assert.equal(r.status, 0, r.stderr); assert.match(r.stderr, /step cap reached \(4\/4\).*resume with -s ses_dcdf7c290ffeEU8DUs7z5ts7Y8/);
  assert.doesNotMatch(read('run.log'), /--dir/);
  cap(dir + '/project', 9);
  r = go(); assert.equal(r.status, 0, r.stderr); assert.doesNotMatch(r.stderr, /step cap/);
});

test('oc-run --allow needs a session and an existing, narrow directory', { skip: !hasJq && 'jq missing' }, t => {
  const { dir, env, run, read } = setup(t);
  assert.equal(run('--allow', dir, 'x').status, 2);
  for (const broad of ['/', os.homedir(), dir + '/missing']) assert.equal(run('-s', 'ses_1', '--allow', broad, 'x').status, 2, broad);
  assert.equal(read('api.log'), ''); assert.equal(read('run.log'), '');
  fs.writeFileSync(dir + '/bin/opencode', FAKE.replace('exit 0; fi', `[ "$2" = GET ] && echo '{"data":{"permissions":[]}}'; exit 0; fi`), { mode: 0o755 });
  const r = spawnSync(ocRun, ['-s', 'ses_1', '--allow', dir + '/tmp', 'x'], { env, encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(read('api.log').includes(`PATCH /api/session/ses_1 --data`) && read('api.log').includes(`"${fs.realpathSync(dir)}/tmp/*"`));
});
