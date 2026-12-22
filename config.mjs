import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { INSTALL_DIR } from './sandbox.mjs';
import { defaultPolicy, explicitlyDenied } from './defaults.mjs';
import { policyPaths, privatePaths } from './policy.mjs';

const DROP = new Set(['list', 'todowrite', 'lsp', 'doom_loop']);
function rules(value) {
  if (Array.isArray(value)) return value.map(r => ({ ...r }));
  const out = [];
  for (let [action, resources] of Object.entries(value ?? {})) {
    if (DROP.has(action)) continue;
    action = ({ bash: 'shell', task: 'subagent' })[action] ?? action;
    if (typeof resources === 'string') resources = { '*': resources };
    for (const [resource, effect] of Object.entries(resources)) out.push({ action, resource, effect });
  }
  return out;
}
const key = r => JSON.stringify([r.action, r.resource]);
function enforce(existing, additions) {
  const keys = new Set(additions.map(key));
  // Installer defaults must not lift an existing denial, including a broader
  // wildcard or a command-specific denial overridden by a later '*' default.
  const denies = existing.filter(r => r.effect === 'deny'
    && !additions.some(a => key(a) === key(r) && a.effect === 'deny')
    && additions.some(a => a.effect !== 'deny' && (a.action === r.action || a.action === '*' || r.action === '*')));
  const merged = [...existing.filter(r => !keys.has(key(r))), ...additions];
  for (const rule of denies) {
    // Avoid duplicating managed defaults on every upgrade.
    const i = merged.findIndex(r => key(r) === key(rule) && r.effect === 'deny');
    if (i >= 0) merged.splice(i, 1);
    merged.push(rule);
  }
  // The last matching rule wins, so an earlier rule with the same action and resource never decides.
  return merged.filter((rule, i) => merged.findLastIndex(r => key(r) === key(rule)) === i);
}
function pluginTarget(entry) {
  const spec = typeof entry === 'string' ? entry : entry.package;
  if (spec.startsWith('/') || spec.startsWith('file:')) return spec.replace(/^file:\/\//, '');
  return spec.replace(/(?<!^)@.*$/, '');
}
function previousSandbox(entry) {
  const target = pluginTarget(entry);
  if (target === 'opencode-workspace-sandbox') return true;
  if (!path.isAbsolute(target)) return false;
  try {
    const directory = fs.statSync(target).isDirectory() ? target : path.dirname(target);
    return JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8')).name === 'opencode-workspace-sandbox';
  } catch { return false; }
}

function superpowersEntry(entry) {
  const target = pluginTarget(entry);
  if (target === 'superpowers') return true;
  if (!path.isAbsolute(target)) return false;
  if (target.endsWith('/integrations/superpowers')) return true;
  try { return JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8')).name === 'opencode-kit-superpowers'; }
  catch { return false; }
}

export function migrateConfig(input, { home = os.homedir(), pluginPath = INSTALL_DIR, accessPolicy, paths = policyPaths(home, {}) } = {}) {
  if (!path.isAbsolute(home) || !path.isAbsolute(pluginPath)) throw new Error('home and pluginPath must be absolute');
  const out = structuredClone(input);
  out.experimental = { ...out.experimental };
  if (out.subagent_depth !== undefined) out.experimental.subagent_depth = out.subagent_depth;
  delete out.subagent_depth;
  out.agents = Object.fromEntries(Object.entries(out.agents ?? out.agent ?? {}).map(([name, raw]) => {
    const agent = { ...raw };
    if (raw.system !== undefined || raw.prompt !== undefined) agent.system = raw.system ?? raw.prompt;
    delete agent.prompt;
    agent.permissions = rules(raw.permissions ?? raw.permission);
    const adapted = agent.permissions.filter(rule => rule.action === 'shell').flatMap(rule => [
      { ...rule, action: 'sandbox_shell' },
      ...(rule.effect === 'deny' ? [{ ...rule, action: 'shell_unsandboxed' }] : []),
    ]).map(rule => agent.permissions.some(existing => existing.action === rule.action && existing.resource === rule.resource && existing.effect === 'deny') ? { ...rule, effect: 'deny' } : rule);
    agent.permissions = enforce(agent.permissions, adapted);
    delete agent.permission;
    return [name, agent];
  }));
  delete out.agent;
  const profile = accessPolicy ?? defaultPolicy(out.agents);
  for (const [id, access] of Object.entries(profile.agents)) {
    if (!out.agents[id] && !['plan', 'explore'].includes(id)) continue;
    const agent = out.agents[id] ?? { permissions: [] };
    const additions = [];
    if (access.profile !== 'workspace-write') {
      if (!explicitlyDenied(agent.permissions, 'edit') || access.profile === 'planner') {
        additions.push({ action: 'edit', resource: '*', effect: 'deny' });
        for (const root of access.planningRoots) {
          additions.push({ action: 'edit', resource: root + '/**', effect: 'allow' },
            { action: 'edit', resource: '**/' + root + '/**', effect: 'allow' });
        }
        additions.push({ action: 'edit', resource: profile.scratchRoot + '/**', effect: 'allow' });
      }
      additions.push(
        { action: 'execute', resource: '*', effect: 'deny' },
        { action: 'opencode_worktree_create', resource: '*', effect: 'deny' },
        { action: 'opencode_worktree_remove', resource: '*', effect: 'deny' },
      );
    }
    if (access.profile === 'read-only' && agent.mode === 'subagent') {
      additions.push(
        { action: 'subagent', resource: '*', effect: 'deny' },
        { action: 'question', resource: '*', effect: 'deny' },
        { action: 'workspace_approve', resource: '*', effect: 'deny' },
      );
    }
    if (!access.shell) {
      additions.push({ action: 'sandbox_shell', resource: '*', effect: 'deny' }, { action: 'sandbox_job', resource: '*', effect: 'deny' });
    }
    if (access.escape === 'deny') additions.push({ action: 'shell_unsandboxed', resource: '*', effect: 'deny' });
    agent.permissions = enforce(agent.permissions, additions); out.agents[id] = agent;
  }
  const dataDirs = [...new Set([path.join(home, '.local/share/opencode'), paths.dataDir].filter(Boolean))];
  const dataDirSet = new Set(dataDirs);
  const additions = [
    { action: 'shell', resource: '*', effect: 'deny' },
    { action: 'sandbox_shell', resource: '*', effect: 'allow' },
    { action: 'sandbox_job', resource: '*', effect: 'allow' },
    { action: 'shell_unsandboxed', resource: '*', effect: 'ask' },
    { action: 'external_directory', resource: '*', effect: 'ask' },
    { action: 'external_directory', resource: profile.scratchRoot + '/*', effect: 'allow' },
    { action: 'webfetch', resource: '*', effect: 'allow' },
    { action: 'websearch', resource: '*', effect: 'allow' },
    { action: 'automation_*', resource: '*', effect: 'deny' },
    // A session created in, or prompted from, another directory gets that directory as its workspace without
    // workspace_approve. OpenCode 2.6 raises no permission event for these and ignores 'ask'; only a deny removes them.
    { action: 'opencode_session_create', resource: '*', effect: 'deny' },
    { action: 'opencode_session_prompt', resource: '*', effect: 'deny' },
    { action: 'generate_image', resource: '*', effect: 'deny' },
    { action: 'generate_video', resource: '*', effect: 'deny' },
    ...dataDirs.flatMap(dir => [
      { action: 'read', resource: dir, effect: 'deny' },
      { action: 'edit', resource: dir, effect: 'deny' },
      { action: 'read', resource: dir + '/**', effect: 'deny' },
      { action: 'edit', resource: dir + '/**', effect: 'deny' },
      { action: 'read', resource: path.join(dir, 'worktree/**'), effect: 'allow' },
      { action: 'edit', resource: path.join(dir, 'worktree/**'), effect: 'allow' },
    ]),
    { action: 'read', resource: '*.env', effect: 'deny' },
    { action: 'read', resource: '*.env.*', effect: 'deny' },
    { action: 'read', resource: '*.env.example', effect: 'allow' },
    ...['**/opencode.json', '**/opencode.jsonc', '**/.opencode/**', '**/.agents/**', '**/.claude/**', '**/.mcp.json'].map(resource => ({ action: 'edit', resource, effect: 'ask' })),
  ];
  const sensitive = ['.ssh', '.aws', '.gnupg', '.config/gh', '.docker', '.kube', '.azure', '.config/gcloud',
    '.local/state/opencode', '.codex', '.claude'];
  for (const name of sensitive) for (const action of ['read', 'edit']) {
    additions.push({ action, resource: path.join(home, name, '**'), effect: 'deny' });
  }
  for (const name of ['.git-credentials', '.netrc', '.npmrc', '.pypirc', '.claude.json', '.config/opencode/service.json']) {
    for (const action of ['read', 'edit']) additions.push({ action, resource: path.join(home, name), effect: 'deny' });
  }
  const immutable = [...new Set([path.join(home, '.config/opencode'), paths.configDir, path.join(home, '.cache/opencode'), paths.kitConfig, paths.store, pluginPath])];
  for (const name of immutable) additions.push({ action: 'edit', resource: name + '/**', effect: 'deny' });
  // OpenCode writes desktop-browser captures here; the rest of its cache holds loadable code and stays immutable.
  additions.push({ action: 'edit', resource: path.join(home, '.cache/opencode/browser-exports/**'), effect: 'allow' });
  const privateHistory = [paths.kitConfig + '/**', paths.state ?? path.join(paths.store, 'state.json')];
  for (const resource of privateHistory) additions.push({ action: 'read', resource, effect: 'deny' });
  const privateLocations = [...new Set([...privatePaths(home, {}), paths.configDir, paths.stateDir, paths.kitConfig, paths.state].filter(v => v && !dataDirSet.has(v)))];
  for (const location of privateLocations) for (const resource of [location, location+'/**']) {
    additions.push({action:'read',resource,effect:'deny'}, {action:'edit',resource,effect:'deny'});
  }
  out.permissions = enforce(rules(out.permissions ?? out.permission), additions);
  delete out.permission;
  out.plugins = [...(out.plugins ?? [])].filter(entry => (typeof entry === 'string' ? entry : entry.package) !== pluginPath && !previousSandbox(entry));
  out.plugins = out.plugins.map(entry => superpowersEntry(entry)
    ? { ...(typeof entry === 'object' ? entry : {}), package: path.join(pluginPath, 'integrations/superpowers') } : entry);
  out.plugins.push({ package: pluginPath });
  const policies = [
    { action: 'tool.use', resource: 'shell:*', effect: 'deny' },
    { action: 'integration.use', resource: 'plugin:*', effect: 'deny' },
    // A writable project may create configuration in a brand-new directory.
    // Do not let configuration discovery turn that text into a host process.
    { action: 'integration.use', resource: 'mcp:*', effect: 'deny' },
    ...out.plugins.map(entry => ({ action: 'integration.use', resource: 'plugin:' + pluginTarget(entry), effect: 'allow' })),
    ...immutable.map(name => ({ action: 'tool.use', resource: 'edit:' + name + '/**', effect: 'deny' })),
    ...privateHistory.map(name => ({ action: 'tool.use', resource: 'read:' + name, effect: 'deny' })),
  ];
  out.policies = enforce(out.policies ?? [], policies);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  const option = name => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1]; };
  const input = option('--input');
  if (!input) throw new Error('Usage: node config.mjs --input FILE [--output FILE] [--plugin DIR]');
  const output = option('--output');
  if (output && path.resolve(output) === path.resolve(input)) throw new Error('Refusing to overwrite the input config; generate and review a separate file');
  const result = migrateConfig(JSON.parse(fs.readFileSync(input, 'utf8')), {
    pluginPath: option('--plugin') ?? INSTALL_DIR,
    paths: policyPaths(os.homedir(), process.env),
  });
  const text = JSON.stringify(result, null, 2) + '\n';
  if (output) fs.writeFileSync(output, text, { mode: 0o600 });
  else process.stdout.write(text);
}
