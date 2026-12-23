import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { planInstall, listInstalled, claudeSkillDir } from './install.mjs';
import { loadPolicy } from '../policy.mjs';
import { runSandbox, inspectScratchHealth } from '../sandbox.mjs';

export const TESTED = { opencode: ['2.1.3', '2.1.4', '2.2.1', '2.2.3', '2.2.4', '2.3.2', '2.4.1', '2.4.2', '2.4.3', '2.4.6', '2.5.0', '2.6.7'], bwrap: ['0.13.1'] };
// The usage dashboard needs the plugin API of 2.2.4 and later.
export const TESTED_USAGE = TESTED.opencode.slice(TESTED.opencode.indexOf('2.2.4'));
export const supportedPlatform = (platform = process.platform, arch = process.arch) => platform === 'linux' && arch === 'x64';
function version(command) {
  const r = spawnSync(command, ['--version'], { encoding: 'utf8', timeout: 5000 });
  if (r.error || r.status !== 0) throw new Error(command + ' is unavailable');
  return (r.stdout + r.stderr).match(/\d+\.\d+\.\d+/)?.[0];
}
export function checkCompatibility() {
  if (!supportedPlatform()) throw new Error('Installer and sandbox support Linux x86-64 only');
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22 or later is required; tested with Node.js 26');
  const result = { opencode: version('opencode'), bwrap: version('/usr/bin/bwrap') };
  for (const key of Object.keys(TESTED)) if (!TESTED[key].includes(result[key])) throw new Error(`Untested ${key} version ${result[key]}; this release requires ${TESTED[key].join(' or ')}`);
  return result;
}
export function checkUsageCompatibility() {
  const installed = version('opencode');
  if (!TESTED_USAGE.includes(installed)) throw new Error('The usage dashboard requires OpenCode ' + TESTED_USAGE.join(' or ') + '; found ' + installed);
  return installed;
}
export async function doctor(paths, { execute = true } = {}) {
  const checks = []; const check = (name, okay, detail) => checks.push({ name, okay, detail });
  check('platform', supportedPlatform(), `${process.platform}/${process.arch}`);
  let installed;
  try { installed = listInstalled(paths); } catch (e) { check('state', false, e.message); return checks; }
  const sandbox = installed.some(c => c.id === 'sandbox');
  // A customized Claude skill has its own check and says nothing about the OpenCode components.
  const configConflicts = plan => plan.conflicts.filter(c => !c.key.startsWith('claude-skill:'));
  if (installed.some(c => c.id === 'ponytail')) {
    try {
      const plan = planInstall(paths, {});
      check('Ponytail skills', !configConflicts(plan).length, 'Ponytail 5.4.0; native text skills; main mode explicit-only; existing agent permissions retained');
    } catch (e) { check('Ponytail skills', false, e.message); }
  }
  if (installed.some(c => c.id === 'claude-skill')) {
    try {
      const plan = planInstall(paths, {});
      const skillConflict = plan.conflicts.some(c => c.key.startsWith('claude-skill:'));
      const dir = claudeSkillDir(paths);
      fs.accessSync(path.join(dir, 'SKILL.md'), fs.constants.R_OK);
      fs.accessSync(path.join(dir, 'scripts/oc-run'), fs.constants.X_OK);
      const jq = spawnSync('jq', ['--version'], { encoding: 'utf8', timeout: 5000 });
      const hasJq = !jq.error && jq.status === 0;
      const okay = !skillConflict && hasJq;
      check('Claude Code skill', okay, !hasJq
        ? 'jq is required by ~/.claude/skills/opencode-subagent/scripts/oc-run'
        : skillConflict
          ? 'Managed Claude skill files changed; review an update preview'
          : '~/.claude/skills/opencode-subagent installed with executable scripts/oc-run and jq available');
    } catch (e) { check('Claude Code skill', false, e.message); }
  }
  if(installed.some(c=>c.id==='usage')){
    try{
      const v=checkUsageCompatibility(),plan=planInstall(paths,{});
      check('usage dashboard',!configConflicts(plan).length,'OpenCode '+v+'; /usage-live; live metadata only; no history backfill');
    }catch(e){check('usage dashboard',false,e.message);}
  }
  if (!sandbox) { check('sandbox', true, 'not installed: kit does not isolate agent commands'); return checks; }
  try { check('versions', true, JSON.stringify(checkCompatibility())); } catch (e) { check('versions', false, e.message); }
  let policy;
  try { policy = loadPolicy(paths.policy); check('trusted agent profiles', true, Object.entries(policy.agents).map(([id, a]) => `${id}: ${a.profile}, shell=${a.shell}, escape=${a.escape}`).join('; ')); }
  catch (e) { check('trusted agent profiles', false, e.message); }
  try {
    const plan = planInstall(paths, {});
    const changed = configConflicts(plan).length;
    check('managed settings and code', !changed, changed ? 'Managed settings changed; review an update preview' : 'Native shell hard policy and managed settings match the installation');
  } catch (e) { check('managed settings and code', false, e.message); }
  if (policy) {
    const scratch = inspectScratchHealth(policy.scratchRoot);
    check('scratch and locks', scratch.ok, scratch.detail);
  }
  const claudeSkillsDir = path.join(paths.home, '.claude', 'skills');
  const claudeDisabled = ['1', 'true'].includes(String(process.env.OPENCODE_DISABLE_CLAUDE_CODE_SKILLS ?? '').toLowerCase())
    || ['1', 'true'].includes(String(process.env.OPENCODE_DISABLE_CLAUDE_CODE ?? '').toLowerCase());
  if (fs.existsSync(claudeSkillsDir)) {
    check('Claude skill isolation', claudeDisabled, claudeDisabled
      ? 'OPENCODE_DISABLE_CLAUDE_CODE_SKILLS is active in current shell (~/.claude/skills excluded; ensure the OpenCode service inherits it if managed separately)'
      : '~/.claude/skills exists and can shadow OpenCode skills with sandbox-blocked paths; set OPENCODE_DISABLE_CLAUDE_CODE_SKILLS=1 and restart OpenCode');
  } else {
    check('Claude skill isolation', true, 'no ~/.claude/skills present');
  }
  if (execute && policy) {
    // /tmp is intentionally private/writable inside bwrap. Use a host-visible
    // parent so the outside-write check exercises a read-only host mount.
    const root = fs.mkdtempSync('/var/tmp/opencode-kit-doctor-');
    try {
      const workspace = path.join(root, 'project'); fs.mkdirSync(workspace);
      const outside = path.join(root, 'outside');
      const command = 'touch inside; if touch ../outside 2>/dev/null; then exit 91; fi; printf sandbox-ok';
      const r = await runSandbox({ workspace, cwd: workspace, command, scratchRoot: policy.scratchRoot, timeout: 10000 });
      const workspaceWrite = fs.existsSync(path.join(workspace, 'inside')), outsideWrite = fs.existsSync(outside);
      check('real bubblewrap execution', r.exit_code === 0 && workspaceWrite && !outsideWrite,
        JSON.stringify({ exitCode: r.exit_code, workspaceWrite, outsideWrite, output: r.content }));
    } catch (e) { check('real bubblewrap execution', false, e.message); }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
  }
  return checks;
}
