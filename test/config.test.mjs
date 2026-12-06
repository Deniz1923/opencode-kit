import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { migrateConfig } from '../config.mjs';
import { defaultPolicy } from '../defaults.mjs';

const source = {
  model: 'provider/model', default_agent: 'build', share: 'manual', instructions: [],
  subagent_depth: 2, experimental: { todo: true }, extra_setting: { preserve: true },
  plugins: ['@prevalentware/opencode-goal-plugin', 'superpowers@git+https://github.com/obra/superpowers.git'],
  permission: { edit: 'allow', bash: { '*': 'ask', 'pwd': 'allow' }, read: { '*.env': 'deny' } },
  agent: { build: { mode: 'primary', prompt: 'MY EXACT PROMPT' },
    explore: { mode: 'subagent', prompt: 'EXPLORE', permission: { edit: 'deny' } } },
};
const opts = { home: '/home/test', pluginPath: '/home/test/addons/sandbox' };
test('configured Superpowers uses the managed producer adapter across code upgrades', () => {
  const once = migrateConfig(source, opts);
  assert.ok(once.plugins.some(p => p.package === '/home/test/addons/sandbox/integrations/superpowers'));
  assert.ok(!once.plugins.some(p => typeof p === 'string' && p.startsWith('superpowers@')));
  const twice = migrateConfig(once, { ...opts, pluginPath: '/new/sandbox' });
  assert.equal(twice.plugins.filter(p => typeof p === 'object' && p.package.endsWith('/integrations/superpowers')).length, 1);
  assert.ok(twice.plugins.some(p => p.package === '/new/sandbox/integrations/superpowers'));
});

test('migration preserves unrelated settings, prompts, plugins and original input', () => {
  const before = structuredClone(source); const c = migrateConfig(source, opts);
  assert.deepEqual(source, before);
  assert.equal(c.model, 'provider/model');
  assert.deepEqual(c.extra_setting, { preserve: true });
  assert.deepEqual(c.experimental, { todo: true, subagent_depth: 2 });
  assert.equal(c.agents.build.system, 'MY EXACT PROMPT');
  assert.equal(c.agents.explore.system, 'EXPLORE');
  assert.equal(c.plugins[0], source.plugins[0]);
  assert.deepEqual(c.plugins[1], {package:'/home/test/addons/sandbox/integrations/superpowers'});
  assert.ok(!('permission' in c)); assert.ok(!('agent' in c));
  assert.ok(!('subagent_depth' in c));
});

test('migration enforces native shell denial and permits only sandboxed ordinary commands', () => {
  const c = migrateConfig(source, opts);
  assert.ok(c.permissions.some(r => r.action === 'shell' && r.effect === 'deny' && r.resource === '*'));
  assert.ok(c.policies.some(r => r.action === 'tool.use' && r.resource === 'shell:*' && r.effect === 'deny'));
  assert.ok(c.permissions.some(r => r.action === 'sandbox_shell' && r.effect === 'allow'));
  assert.ok(c.permissions.some(r => r.action === 'shell_unsandboxed' && r.effect === 'ask'));
  assert.ok(c.policies.some(r => r.action === 'integration.use' && r.resource === 'plugin:*' && r.effect === 'deny'));
  assert.ok(c.policies.some(r => r.resource === 'plugin:/home/test/addons/sandbox' && r.effect === 'allow'));
});

test('global config and implementation denials override project configuration asks', () => {
  const c = migrateConfig(source, opts);
  const ask = c.permissions.findIndex(r => r.action === 'edit' && r.resource === '**/opencode.json');
  const deny = c.permissions.findIndex(r => r.action === 'edit' && r.resource === '/home/test/.config/opencode/**');
  assert.ok(deny > ask);
  assert.ok(c.policies.some(r => r.resource === 'edit:/home/test/addons/sandbox/**' && r.effect === 'deny'));
  assert.ok(c.agents.explore.permissions.some(r => r.action === 'shell_unsandboxed' && r.effect === 'deny'));
  for (const resource of ['**/.agents/**', '**/.claude/**']) {
    assert.ok(c.permissions.some(r => r.action === 'edit' && r.resource === resource && r.effect === 'ask'));
  }
});

test('Claude Code skills are readable but not editable despite the ~/.claude denials', () => {
  const c = migrateConfig(source, opts), root = '/home/test/.claude/skills';
  const last = (action, resource) => c.permissions.map((r, i) => r.action === action && r.resource === resource ? i : -1).filter(i => i >= 0).pop();
  for (const resource of [root, root + '/**']) {
    const allow = last('read', resource);
    assert.equal(c.permissions[allow].effect, 'allow');
    assert.ok(allow > c.permissions.findIndex(r => r.action === 'read' && r.resource === '/home/test/.claude/**' && r.effect === 'deny'));
    assert.equal(c.permissions.some(r => r.action === 'edit' && r.resource === resource && r.effect === 'allow'), false);
  }
  assert.ok(c.permissions.some(r => r.action === 'edit' && r.resource === '/home/test/.claude/**' && r.effect === 'deny'));
});

test('migration is idempotent and preserves custom V2 settings and policies', () => {
  const once = migrateConfig({ ...source, policies: [{ action: 'provider.use', resource: 'blocked', effect: 'deny' }] }, opts);
  assert.deepEqual(migrateConfig(once, opts), once);
  assert.ok(once.policies.some(r => r.resource === 'blocked'));
});

test('planner and imported reviewer rules agree with selected access profiles', () => {
  const c = migrateConfig({ agents: {
    plan: { mode: 'primary' },
    'other/reviewer': { mode: 'subagent', permissions: [{ action: 'edit', resource: '*', effect: 'deny' }, { action: 'shell', resource: '*', effect: 'deny' }] },
  } }, opts);
  const p = defaultPolicy(c.agents);
  assert.equal(p.agents.plan.profile, 'planner');
  assert.ok(c.agents.plan.permissions.some(r => r.action === 'edit' && r.resource === '*' && r.effect === 'deny'));
  assert.ok(c.agents.plan.permissions.some(r => r.action === 'edit' && r.resource === 'docs/superpowers/plans/**' && r.effect === 'allow'));
  assert.ok(c.agents['other/reviewer'].permissions.some(r => r.action === 'sandbox_shell' && r.effect === 'deny'));
  assert.ok(c.agents['other/reviewer'].permissions.some(r => r.action === 'shell_unsandboxed' && r.effect === 'deny'));
});
test('replaces a prior local sandbox implementation while preserving other plugins', t => {
  const previous = fs.mkdtempSync(path.join(os.tmpdir(), 'old-sandbox-'));
  t.after(() => fs.rmSync(previous, { recursive: true, force: true }));
  fs.writeFileSync(path.join(previous, 'package.json'), JSON.stringify({ name: 'opencode-workspace-sandbox' }));
  const c = migrateConfig({ plugins: [previous, 'other-plugin'] }, { pluginPath: '/new/sandbox' });
  assert.deepEqual(c.plugins, ['other-plugin', { package: '/new/sandbox' }]);
});
test('installer state and backups have native-read hard denials', () => {
  const c = migrateConfig({}, { home: '/home/friend', pluginPath: '/store/plugin' });
  for (const resource of ['/home/friend/.config/opencode-kit/**', '/home/friend/.local/share/opencode-kit/state.json']) {
    assert.ok(c.permissions.some(r => r.action === 'read' && r.resource === resource && r.effect === 'deny'));
    assert.ok(c.policies.some(r => r.action === 'tool.use' && r.resource === 'read:' + resource && r.effect === 'deny'));
  }
});

test('migration preserves global denials including wildcard and scoped rules', () => {
  const denies = [
    {action: 'webfetch', resource: '*', effect: 'deny'},
    {action: 'shell_unsandboxed', resource: '*', effect: 'deny'},
    {action: 'sandbox_shell', resource: 'curl *', effect: 'deny'},
    {action: 'external_directory', resource: '/private/*', effect: 'deny'},
    {action: '*', resource: '*', effect: 'deny'},
  ];
  const c = migrateConfig({permissions: denies}, opts);
  for (const rule of denies) assert.ok(c.permissions.some(r => JSON.stringify(r) === JSON.stringify(rule)));
  const last = c.permissions.at(-1);
  assert.deepEqual(last, denies.at(-1));
  assert.deepEqual(migrateConfig(c, opts), c);
});

test('project configuration cannot introduce host MCP processes', () => {
  const c=migrateConfig({},opts);
  assert.ok(c.policies.some(r=>r.action==='integration.use' && r.resource==='mcp:*' && r.effect==='deny'));
});

test('migration allows sandbox_job globally and mirrors shell denial onto sandbox_job', () => {
  const c = migrateConfig({
    agents: {
      'strict/reviewer': { mode: 'subagent', permissions: [{ action: 'shell', resource: '*', effect: 'deny' }] },
    },
  }, opts);
  assert.ok(c.permissions.some(r => r.action === 'sandbox_job' && r.resource === '*' && r.effect === 'allow'));
  assert.ok(c.agents['strict/reviewer'].permissions.some(r => r.action === 'sandbox_job' && r.resource === '*' && r.effect === 'deny'));
});

test('non-workspace-write agents deny execute and worktree creation, and read-only subagents deny subagent', () => {
  const c = migrateConfig({
    agents: {
      plan: { mode: 'primary' },
      explore: { mode: 'subagent' },
      debugger: { mode: 'subagent' },
      build: { mode: 'primary' },
    },
  }, opts);
  for (const id of ['plan', 'explore', 'debugger']) {
    for (const action of ['execute', 'opencode_worktree_create', 'opencode_worktree_remove']) {
      assert.ok(c.agents[id].permissions.some(r => r.action === action && r.resource === '*' && r.effect === 'deny'), `${id} missing ${action} deny`);
    }
  }
  assert.ok(c.agents.explore.permissions.some(r => r.action === 'subagent' && r.resource === '*' && r.effect === 'deny'));
  assert.ok(c.agents.explore.permissions.some(r => r.action === 'question' && r.resource === '*' && r.effect === 'deny'));
  assert.ok(c.agents.explore.permissions.some(r => r.action === 'workspace_approve' && r.resource === '*' && r.effect === 'deny'));
  assert.ok(!c.agents.explore.permissions.some(r => ['webfetch', 'websearch', 'skill'].includes(r.action) && r.effect === 'deny'));
  assert.ok(!c.agents.plan.permissions.some(r => r.action === 'subagent' && r.effect === 'deny'));
  assert.ok(!c.agents.build.permissions?.some(r => r.action === 'execute' && r.effect === 'deny'));
  for (const action of ['automation_*', 'generate_image', 'generate_video']) {
    assert.ok(c.permissions.some(r => r.action === action && r.resource === '*' && r.effect === 'deny'), `missing global ${action} deny`);
  }
  const workerPolicy = defaultPolicy({ worker: { mode: 'primary' } });
  assert.deepEqual(workerPolicy.agents.worker, { profile: 'workspace-write', shell: true, escape: 'deny', planningRoots: [] });
});

test('explicit escape and planning-root overrides are honored without split-brain or downgrade', () => {
  const base = {
    agents: {
      debugger: { mode: 'subagent' },
      plan: {
        mode: 'primary',
        permissions: [
          { action: 'edit', resource: '*', effect: 'deny' },
          { action: 'edit', resource: 'docs/superpowers/plans/**', effect: 'allow' },
        ],
      },
    },
  };
  const policy = defaultPolicy(base.agents, { overrides: { debugger: { escape: 'ask' }, plan: { planningRoots: ['docs/designs'] } } });
  assert.equal(policy.agents.debugger.escape, 'ask');
  assert.equal(policy.agents.plan.profile, 'planner');
  assert.deepEqual(policy.agents.plan.planningRoots, ['docs/designs']);
  const c = migrateConfig(base, { ...opts, accessPolicy: policy });
  assert.ok(!c.agents.debugger.permissions.some(r => r.action === 'shell_unsandboxed' && r.effect === 'deny'));
  assert.ok(c.agents.plan.permissions.some(r => r.action === 'edit' && r.resource === 'docs/designs/**' && r.effect === 'allow'));
});

test('opencode worktree allow rules follow dataDir denies, precede .env/config guards, and remain idempotent', () => {
  const paths = {
    home: '/home/test',
    configDir: '/home/test/.config/opencode',
    kitConfig: '/home/test/.config/opencode-kit',
    policy: '/home/test/.config/opencode-kit/policy.json',
    store: '/home/test/.local/share/opencode-kit',
    state: '/home/test/.local/share/opencode-kit/state.json',
    dataDir: '/custom/data/opencode',
    stateDir: '/home/test/.local/state/opencode',
    cacheDir: '/home/test/.cache/opencode',
  };
  const customOpts = { home: '/home/test', pluginPath: '/home/test/addons/sandbox', paths };
  const once = migrateConfig(source, customOpts);
  for (const dataDir of ['/home/test/.local/share/opencode', '/custom/data/opencode']) {
    for (const action of ['read', 'edit']) {
      const denyAll = once.permissions.findIndex(r => r.action === action && r.resource === dataDir + '/**' && r.effect === 'deny');
      const allowWt = once.permissions.findIndex(r => r.action === action && r.resource === path.join(dataDir, 'worktree/**') && r.effect === 'allow');
      assert.ok(denyAll >= 0, `missing ${action} deny for ${dataDir}`);
      assert.ok(allowWt > denyAll, `expected ${action} allow for worktree after ${dataDir} deny`);
      assert.equal(once.permissions.findLastIndex(r => r.action === action && r.resource === dataDir + '/**' && r.effect === 'deny'), denyAll);
    }
  }
  const readWt = once.permissions.findIndex(r => r.action === 'read' && r.resource === '/custom/data/opencode/worktree/**' && r.effect === 'allow');
  const readEnv = once.permissions.findIndex(r => r.action === 'read' && r.resource === '*.env' && r.effect === 'deny');
  const editWt = once.permissions.findIndex(r => r.action === 'edit' && r.resource === '/custom/data/opencode/worktree/**' && r.effect === 'allow');
  const editJsonAsk = once.permissions.findIndex(r => r.action === 'edit' && r.resource === '**/opencode.json' && r.effect === 'ask');
  const editCfgDeny = once.permissions.findIndex(r => r.action === 'edit' && r.resource === '/home/test/.config/opencode/**' && r.effect === 'deny');
  assert.ok(readEnv > readWt);
  assert.ok(editJsonAsk > editWt);
  assert.ok(editCfgDeny > editJsonAsk);
  assert.deepEqual(migrateConfig(once, customOpts), once);
});
