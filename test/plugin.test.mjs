import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createPlugin } from '../index.js';
import { policyPaths } from '../policy.mjs';
import { workspaceStore } from '../workspaces.mjs';

function host(t, { deny = false, nativeTemp = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-plugin-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'project'); fs.mkdirSync(workspace);
  const tools = new Map(), hooks = new Map(); const requests = [];
  fs.mkdirSync(path.join(root, 'config'));
  const policyFile = path.join(root, 'config/policy.json');
  fs.writeFileSync(policyFile, JSON.stringify({schemaVersion:1,scratchRoot:path.join(root,'scratch'),agents:{
    build:{profile:'workspace-write',shell:true,escape:'ask'},
    chat:{profile:'workspace-write',shell:true,escape:'ask'},
    plan:{profile:'planner',shell:true,escape:'deny'},
    explore:{profile:'read-only',shell:true,escape:'deny'},
    'foreign/reviewer':{profile:'read-only',shell:true,escape:'deny'},
    'strict/reviewer':{profile:'read-only',shell:false,escape:'deny'}
  }}), {mode:0o600});
  const nativeTempRoot = path.join(root, 'opencode-tmp');
  const plugin = createPlugin({ policyFile, ...(nativeTemp ? {nativeTempRoot} : {}) });
  const ctx = {
    options: { scratchRoot: path.join(root, 'scratch') },
    location: { directory: workspace, project: { canonical: workspace } },
    agent: { get: async () => ({ permissions: ['skill', 'subagent', 'execute', 'todo*', '*goal*'].map(action => ({ action, resource: '*', effect: 'deny' })) }) },
    session: { get: async () => ({ location: { directory: workspace } }),
      context: async () => [{ type: 'user', text: 'Explain this fully.' }],
      hook: async (name, fn) => hooks.set('session:' + name, fn) },
    permission: {
      hook: async (name, fn) => hooks.set(name, fn),
      assert: async input => { requests.push(input); if (deny) throw new Error('User rejected this request'); },
    },
    tool: { transform: async fn => fn({ add: tool => tools.set(tool.name, tool) }) },
  };
  const toolCtx = { sessionID: 'ses_test', agent: 'build', messageID: 'msg_test', id: 'call_test', signal: new AbortController().signal };
  return { root, workspace, tools, hooks, requests, ctx, toolCtx, plugin, policyFile, nativeTempRoot };
}

const bootstrap = '<EXTREMELY_IMPORTANT>\nYou have superpowers.\n\n**IMPORTANT: The using-superpowers skill content is included below. It is ALREADY LOADED**\nWorkflow instructions\n**Tool Mapping for OpenCode:**\n</EXTREMELY_IMPORTANT>';
test('Chat cleanup preserves messages without retrieving stored session text', async t => {
  const h = host(t); let reads = 0;
  h.ctx.session.context = async () => { reads++; throw new Error('History retrieval forbidden'); };
  await h.plugin.setup(h.ctx); const event = chatContext(), messages = structuredClone(event.messages);
  await h.hooks.get('session:context')(event);
  assert.equal(reads, 0); assert.deepEqual(event.messages, messages);
});
function chatContext(agent = 'chat') {
  return { agent, system: [{ type: 'text', text: 'Keep the user’s answer style.' },
    { type: 'text', text: 'OpenCode goal mode policy:\n- Manage goals only through the goal tools.\nGeneric goal instructions.' }],
  messages: [{ role: 'user', content: [{ type: 'text', text: bootstrap }, { type: 'text', text: 'Explain this fully.' }] }],
  tools: { read: {}, edit: {}, websearch: {}, sandbox_shell: {}, shell_unsandboxed: {} }, options: { maxTokens: 8192 } };
}
test('Chat tool cleanup preserves all user and system instructions', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  const hook = h.hooks.get('session:context'); assert.equal(typeof hook, 'function');
  const event = chatContext(); const tools = structuredClone(event.tools), messages = structuredClone(event.messages), system = structuredClone(event.system);
  await hook(event);
  assert.deepEqual(event.messages, messages);
  assert.deepEqual(event.system, system);
  assert.deepEqual(event.tools, tools); assert.deepEqual(event.options, { maxTokens: 8192 });
});
test('workflow cleanup leaves permitted Build tools untouched and trims policy-denied tools on restricted agents', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  const hook = h.hooks.get('session:context'); assert.equal(typeof hook, 'function');
  const buildEvent = chatContext('build'), buildOriginal = structuredClone(buildEvent);
  await hook(buildEvent);
  assert.deepEqual(buildEvent, buildOriginal);

  const planEvent = chatContext('plan');
  planEvent.tools.write = {}; planEvent.tools.patch = {};
  await hook(planEvent);
  assert.deepEqual(Object.keys(planEvent.tools).sort(), ['edit', 'patch', 'read', 'sandbox_shell', 'websearch', 'write']);

  const explorerEvent = chatContext('explore');
  explorerEvent.tools.write = {}; explorerEvent.tools.patch = {};
  await hook(explorerEvent);
  assert.deepEqual(Object.keys(explorerEvent.tools).sort(), ['read', 'sandbox_shell', 'websearch']);

  const strictEvent = chatContext('strict/reviewer');
  strictEvent.tools.sandbox_job = {}; strictEvent.tools.write = {};
  await hook(strictEvent);
  assert.deepEqual(Object.keys(strictEvent.tools).sort(), ['read', 'websearch']);
});
test('cleanup preserves deliberate skill access, user quotations, and available goal instructions', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  const hook = h.hooks.get('session:context'); assert.equal(typeof hook, 'function');
  const withSkills = chatContext(); withSkills.tools.skill = {};
  const getAgent = h.ctx.agent.get;
  h.ctx.agent.get = async () => ({ permissions: [{ action: 'skill', resource: '*', effect: 'allow' }] });
  const original = structuredClone(withSkills); await hook(withSkills); assert.deepEqual(withSkills, original);
  h.ctx.agent.get = getAgent;
  const quote = chatContext('deniz/chat'); quote.messages[0].content = [{ type: 'text', text: bootstrap }];
  h.ctx.session.context = async () => [{ type: 'user', text: bootstrap }];
  h.ctx.agent.get = async () => ({ permissions: ['skill', 'subagent'].map(action => ({ action, resource: '*', effect: 'deny' })) });
  quote.tools.get_goal = {}; await hook(quote);
  assert.equal(quote.messages[0].content[0].text, bootstrap);
  assert.equal(quote.system.length, 2);
});
test('Chat omits workflow tools even when the host advertises denied definitions', async t => {
  const h = host(t); const getAgent = h.ctx.agent.get;
  h.ctx.agent.get = async () => ({ location: { directory: h.workspace }, data: await getAgent() });
  await h.plugin.setup(h.ctx); const event = chatContext();
  Object.assign(event.tools, { skill: {}, subagent: {}, execute: {}, todowrite: {}, create_goal: {}, opencode_session_move: {} });
  await h.hooks.get('session:context')(event);
  assert.deepEqual(Object.keys(event.tools).sort(), ['edit','read','sandbox_shell','shell_unsandboxed','websearch']);
  assert.equal(event.messages[0].content.length, 2);
});
test('a user quotation with an attachment is preserved using stored user text', async t => {
  const h = host(t); h.ctx.session.context = async () => [{ type: 'user', text: bootstrap }];
  await h.plugin.setup(h.ctx); const event = chatContext();
  event.messages[0].content = [{ type: 'text', text: bootstrap }, { type: 'image', image: 'fixture' }];
  const original = structuredClone(event.messages);
  await h.hooks.get('session:context')(event); assert.deepEqual(event.messages, original);
});
test('cleanup does not remove quoted instructions beside a compaction checkpoint', async t => {
  const h = host(t); h.ctx.session.context = async () => [{ type: 'checkpoint', id: 'checkpoint' }];
  await h.plugin.setup(h.ctx); const event = chatContext('friend/chat');
  event.messages = [{ role: 'assistant', content: [{ type: 'text', text: 'Checkpoint' }] },
    { role: 'user', content: [{ type: 'text', text: bootstrap }] }];
  const original = structuredClone(event.messages);
  await h.hooks.get('session:context')(event);
  assert.deepEqual(event.messages, original);
});
test('an unavailable stored transcript preserves uncertain content without breaking Chat', async t => {
  const h = host(t); h.ctx.session.context = async () => { throw new Error('Unavailable'); };
  await h.plugin.setup(h.ctx); const event = chatContext(), original = structuredClone(event.messages);
  await h.hooks.get('session:context')(event); assert.deepEqual(event.messages, original);
});

test('a quota-rejected title request gets a local title without changing the provider response', async t => {
  const h = host(t), updates = [];
  h.ctx.session.update = async value => updates.push(value);
  await h.plugin.setup(h.ctx);
  const titleHook = h.hooks.get('session:title'); assert.equal(typeof titleHook, 'function');
  await titleHook({ sessionID: 'ses_test', messages: [{ role: 'user', content: [{ type: 'text', text: 'Here is the first message of the conversation:\n\n<message>\nHelp me plan a vegetable garden with tomatoes and peppers.\n</message>\n\nReply with only the title.' }] }] });
  const response = new Response(JSON.stringify({ error: { type: 'FreeUsageLimitError' } }), { status: 429 });
  const event = { sessionID: 'ses_test', kind: 'title', response };
  await h.hooks.get('session:http.response')(event);
  assert.deepEqual(updates, [{ sessionID: 'ses_test', title: 'Plan a vegetable garden with tomatoes and peppers' }]);
  assert.equal(event.response, response); assert.equal(response.bodyUsed, false);
});
test('title fallback leaves manual titles, normal replies, and successful AI titles alone', async t => {
  const h = host(t), updates = [];
  h.ctx.session.update = async value => updates.push(value);
  await h.plugin.setup(h.ctx);
  const titleHook = h.hooks.get('session:title'); assert.equal(typeof titleHook, 'function');
  const capture = () => titleHook({ sessionID: 'ses_test', messages: [{ role: 'user', content: [{ type: 'text', text: 'Here is the first message of the conversation:\n\n<message>\nInstall a compiler on Linux\n</message>\n\nReply with only the title.' }] }] });
  const respond = (kind, status) => h.hooks.get('session:http.response')({sessionID:'ses_test',kind,response:new Response(JSON.stringify({error:{type:'FreeUsageLimitError'}}),{status})});
  await capture(); await respond('primary',429); assert.equal(updates.length,0);
  await respond('title',200); assert.equal(updates.length,0);
  await capture(); h.ctx.session.get = async () => ({ title: 'My own title' });
  await respond('title',429); assert.equal(updates.length,0);
});

test('sandbox tool executes quoted commands inside the trusted session workspace', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  const result = await h.tools.get('sandbox_shell').execute({ command: "printf '%s' 'a; $(touch bad)'; touch okay" }, h.toolCtx);
  assert.equal(result.metadata.exit_code, 0, result.content);
  assert.ok(result.content.includes('a; $(touch bad)'));
  assert.ok(fs.existsSync(path.join(h.workspace, 'okay')));
  assert.ok(!fs.existsSync(path.join(h.workspace, 'bad')));
  assert.equal(h.requests[0].action, 'sandbox_shell');
});

test('denied escapes never spawn and propagate the rejection reason', async t => {
  const h = host(t, { deny: true }); await h.plugin.setup(h.ctx);
  const marker = path.join(h.root, 'must-not-exist');
  await assert.rejects(h.tools.get('shell_unsandboxed').execute({ command: 'touch ' + marker }, h.toolCtx), /User rejected/);
  assert.ok(!fs.existsSync(marker));
});

test('both shell tools include exit codes in model-visible output', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  for (const name of ['sandbox_shell', 'shell_unsandboxed']) {
    for (const code of [0, 7]) {
      const result = await h.tools.get(name).execute({ command: 'exit ' + code }, h.toolCtx);
      assert.equal(result.metadata.exit_code, code);
      assert.match(result.content, new RegExp('\\[exit_code: ' + code + '\\]'));
    }
  }
});

test('permitted escapes run only after the permission assertion', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  const marker = path.join(h.root, 'approved');
  const r = await h.tools.get('shell_unsandboxed').execute({ command: 'touch ' + marker + '; printf approved' }, h.toolCtx);
  assert.equal(r.metadata.exit_code, 0);
  assert.ok(fs.existsSync(marker));
  assert.equal(h.requests[0].action, 'shell_unsandboxed');
  assert.equal(h.requests[0].save, undefined);
  assert.ok(r.content.includes('approved'));
});

test('escape approval and execution use the same requested working directory', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  const sub = path.join(h.workspace, 'sub'); fs.mkdirSync(sub);
  const r = await h.tools.get('shell_unsandboxed').execute({ command: 'touch relative-file; pwd', workdir: sub }, h.toolCtx);
  assert.equal(r.metadata.exit_code, 0);
  assert.ok(fs.existsSync(path.join(sub, 'relative-file')));
  assert.ok(!fs.existsSync(path.join(h.workspace, 'relative-file')));
  assert.equal(h.requests[0].metadata.cwd, sub);
});

test('escape evaluation preserves deny and forces allowed decisions to ask', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  const hook = h.hooks.get('evaluate');
  for (const [effect, wanted] of [['allow', 'ask'], ['ask', 'ask'], ['deny', 'deny']]) {
    const e = { action: 'shell_unsandboxed', effect, agent: 'build', sessionID: 'ses_test' }; await hook(e); assert.equal(e.effect, wanted);
  }
});

test('read-only agents cannot escape even when host permission rules are permissive', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  await assert.rejects(h.tools.get('shell_unsandboxed').execute({ command: 'touch forbidden' }, { ...h.toolCtx, agent: 'explore' }), /cannot.*escape/i);
  const r = await h.tools.get('sandbox_shell').execute({ command: 'touch forbidden' }, { ...h.toolCtx, agent: 'explore' });
  assert.notEqual(r.metadata.exit_code, 0);
  assert.ok(!fs.existsSync(path.join(h.workspace, 'forbidden')));
});

test('foreign agent profiles restrict shell writes and preserve explicit terminal denial', async t => {
  const h = host(t); h.ctx.options.agentPolicies = { 'foreign/reviewer': { profile: 'workspace-write' } };
  await h.plugin.setup(h.ctx);
  const reader = { ...h.toolCtx, agent: 'foreign/reviewer' };
  const r = await h.tools.get('sandbox_shell').execute({ command: 'touch forbidden' }, reader);
  assert.notEqual(r.metadata.exit_code, 0); assert.ok(!fs.existsSync(path.join(h.workspace, 'forbidden')));
  await assert.rejects(h.tools.get('shell_unsandboxed').execute({ command: 'touch forbidden' }, reader), /cannot.*escape/i);
  await assert.rejects(h.tools.get('sandbox_shell').execute({ command: 'true' }, { ...h.toolCtx, agent: 'strict/reviewer' }), /terminal|shell.*denied/i);
});

test('native edit permission guard allows plans but denies source for Planner', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  for (const [target, wanted] of [['src/main.js', 'deny'], ['docs/superpowers/plans/plan.md', 'allow']]) {
    const event = { action: 'edit', effect: 'allow', agent: 'plan', sessionID: 'ses_test', resources: [target] };
    await h.hooks.get('evaluate')(event); assert.equal(event.effect, wanted);
  }
});

test('moving a session cannot expand native or sandbox write access without directory approval', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  await h.hooks.get('session:context')({ sessionID: 'ses_test', agent: 'build', tools: {} });
  const second = path.join(h.root, 'second'); fs.mkdirSync(second);
  h.ctx.session.get = async () => ({ location: { directory: second } });
  const edit = { action: 'edit', effect: 'allow', agent: 'build', sessionID: 'ses_test', resources: ['blocked'] };
  await h.hooks.get('evaluate')(edit); assert.equal(edit.effect, 'deny');
  assert.match(edit.message, /workspace_approve/);
  const result = await h.tools.get('sandbox_shell').execute({ command: 'touch blocked' }, h.toolCtx);
  assert.equal(result.metadata.exit_code, 125); assert.equal(fs.existsSync(path.join(second, 'blocked')), false);
});

test('approved directories survive plugin reloads while rejected requests grant no access', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  await h.hooks.get('session:context')({ sessionID: 'ses_test', agent: 'build', tools: {} });
  const second = path.join(h.root, 'second'); fs.mkdirSync(second);
  h.ctx.session.get = async () => ({ location: { directory: second } });
  const originalAssert = h.ctx.permission.assert;
  h.ctx.permission.assert = async input => { if (input.action === 'workspace_approve') throw new Error('Rejected directory'); return originalAssert(input); };
  await assert.rejects(h.tools.get('workspace_approve').execute({ directory: second }, h.toolCtx), /Rejected directory/);
  let result = await h.tools.get('sandbox_shell').execute({ command: 'touch rejected' }, h.toolCtx);
  assert.equal(result.metadata.exit_code, 125); assert.equal(fs.existsSync(path.join(second, 'rejected')), false);
  h.ctx.permission.assert = originalAssert;
  await h.tools.get('workspace_approve').execute({ directory: second }, h.toolCtx);
  const request = h.requests.find(r => r.action === 'workspace_approve');
  assert.deepEqual(request.resources, [second]); assert.equal(request.metadata.sessionID, 'ses_test');
  // A fresh location/plugin instance must load the same approved session roots.
  h.ctx.location = { directory: second, project: { canonical: second } };
  await createPlugin({ policyFile: h.policyFile }).setup(h.ctx);
  result = await h.tools.get('sandbox_shell').execute({ command: 'touch approved' }, h.toolCtx);
  assert.equal(result.metadata.exit_code, 0, result.content); assert.ok(fs.existsSync(path.join(second, 'approved')));
  const outside = path.join(h.root, 'unapproved'); fs.mkdirSync(outside);
  result = await h.tools.get('sandbox_shell').execute({ command: 'touch blocked', workdir: outside }, h.toolCtx);
  assert.equal(result.metadata.exit_code, 125); assert.equal(fs.existsSync(path.join(outside, 'blocked')), false);
  h.ctx.session.get = async () => ({ location: { directory: h.workspace } });
  result = await h.tools.get('sandbox_shell').execute({ command: 'touch approved-workdir', workdir: second }, h.toolCtx);
  assert.equal(result.metadata.exit_code, 0, result.content); assert.ok(fs.existsSync(path.join(second, 'approved-workdir')));
  result = await h.tools.get('sandbox_shell').execute({ command: 'touch original-still-approved' }, h.toolCtx);
  assert.equal(result.metadata.exit_code, 0, result.content);
});

test('directory approval preserves explicit denial and agent write profiles', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  for (const effect of ['allow', 'ask', 'deny']) {
    const e = { action: 'workspace_approve', effect, agent: 'build', sessionID: 'ses_test' };
    await h.hooks.get('evaluate')(e); assert.equal(e.effect, effect === 'deny' ? 'deny' : 'ask');
  }
  const second = path.join(h.root, 'second'); fs.mkdirSync(second);
  await h.hooks.get('session:context')({ sessionID: 'ses_test', agent: 'build', tools: {} });
  h.ctx.session.get = async () => ({ location: { directory: second } });
  await h.tools.get('workspace_approve').execute({ directory: second }, h.toolCtx);
  const result = await h.tools.get('sandbox_shell').execute({ command: 'touch forbidden' }, { ...h.toolCtx, agent: 'explore' });
  assert.notEqual(result.metadata.exit_code, 0); assert.equal(fs.existsSync(path.join(second, 'forbidden')), false);
  const edit = { action: 'edit', effect: 'allow', agent: 'plan', sessionID: 'ses_test', resources: ['src/main.js'] };
  await h.hooks.get('evaluate')(edit); assert.equal(edit.effect, 'deny');
  const planEdit = { ...edit, effect: 'allow', resources: ['docs/superpowers/plans/allowed.md'] };
  await h.hooks.get('evaluate')(planEdit); assert.equal(planEdit.effect, 'allow');
});

test('subagents inherit approved roots instead of trusting a different session location', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  await h.hooks.get('session:context')({ sessionID: 'ses_test', agent: 'build', tools: {} });
  const outside = path.join(h.root, 'outside'); fs.mkdirSync(outside);
  h.ctx.session.get = async () => ({ parentID: 'ses_test', location: { directory: outside } });
  await h.hooks.get('session:context')({ sessionID: 'ses_child', agent: 'build', tools: {} });
  const r = await h.tools.get('sandbox_shell').execute({ command: 'touch blocked' }, { ...h.toolCtx, sessionID: 'ses_child' });
  assert.equal(r.metadata.exit_code, 125); assert.equal(fs.existsSync(path.join(outside, 'blocked')), false);
});

test('a directory alias changed during approval grants no access', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  const second = path.join(h.root, 'second'), third = path.join(h.root, 'third'), alias = path.join(h.root, 'alias');
  fs.mkdirSync(second); fs.mkdirSync(third); fs.symlinkSync(second, alias);
  h.ctx.permission.assert = async () => { fs.unlinkSync(alias); fs.symlinkSync(third, alias); };
  await assert.rejects(h.tools.get('workspace_approve').execute({ directory: alias }, h.toolCtx), /changed during approval/);
  const r = await h.tools.get('sandbox_shell').execute({ command: 'touch blocked', workdir: second }, h.toolCtx);
  assert.equal(r.metadata.exit_code, 125); assert.equal(fs.existsSync(path.join(second, 'blocked')), false);
});

test('missing policy stops execution instead of guessing agent privileges', async t => {
  const h = host(t); await h.plugin.setup(h.ctx); fs.unlinkSync(h.policyFile);
  await assert.rejects(h.tools.get('sandbox_shell').execute({ command: 'touch forbidden' }, h.toolCtx), /policy.*missing|setup/i);
  assert.ok(!fs.existsSync(path.join(h.workspace, 'forbidden')));
});
test('copied installer config in state and backups is unreadable to sandboxed shell commands', async t => {
  const h = host(t); const previous = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = path.join(h.root, 'data');
  t.after(() => { if (previous === undefined) delete process.env.XDG_DATA_HOME; else process.env.XDG_DATA_HOME = previous; });
  const state = policyPaths().state, backup = path.join(h.root, 'config/backups/one/transaction.json');
  for (const file of [state, backup]) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'fake-provider-secret'); }
  await h.plugin.setup(h.ctx);
  const r = await h.tools.get('sandbox_shell').execute({ command: `cat '${state}' '${backup}'` }, h.toolCtx);
  assert.ok(!r.content.includes('fake-provider-secret'), r.content);
});

test('native reads and searches cannot expose protected data through relative paths or aliases', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  fs.writeFileSync(path.join(h.root, 'config/fake-history'), 'SYNTHETIC-PRIVATE');
  fs.symlinkSync(path.join(h.root, 'config'), path.join(h.workspace, 'alias'));
  for (const [action, resources, metadata] of [
    ['read', ['alias/fake-history'], {}],
    ['grep', ['SYNTHETIC'], {path:'alias'}],
    ['grep', ['SYNTHETIC'], {path:h.root}],
    ['grep', ['SYNTHETIC'], {path:h.workspace}],
  ]) {
    const e = {action, resources, metadata, effect:'allow', agent:'build', sessionID:'ses_test'};
    await h.hooks.get('evaluate')(e); assert.equal(e.effect, 'deny', action);
  }
  fs.unlinkSync(path.join(h.workspace, 'alias'));
  const e = {action:'grep', resources:['source'], metadata:{path:h.workspace}, effect:'allow', agent:'build', sessionID:'ses_test'};
  await h.hooks.get('evaluate')(e); assert.equal(e.effect, 'allow');
});

test('canonical read checks tolerate absent permission metadata and source',async t=>{
 const h=host(t);fs.writeFileSync(path.join(h.workspace,'normal.txt'),'NORMAL-READ');
 h.ctx.permission.assert=async input=>{
  if(input.metadata===null || input.source===null)throw new Error('Expected object at metadata/source');
  h.requests.push(input);
 };
 await h.plugin.setup(h.ctx);
 const e={action:'read',effect:'allow',agent:'build',sessionID:'ses_test',resources:['normal.txt'],metadata:null,source:null};
 await h.hooks.get('evaluate')(e);
 assert.equal(e.effect,'allow',e.message);
 assert.equal(h.requests.length,1);assert.equal(h.requests[0].resources[0],path.join(h.workspace,'normal.txt'));
});

test('session-approved directory boundaries stop asking without overriding denials', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  const second = path.join(h.root, 'second'); fs.mkdirSync(second);
  await h.tools.get('workspace_approve').execute({directory:second}, h.toolCtx);
  for (const initial of ['ask', 'deny']) {
    const e = {action:'external_directory', resources:[second+'/*'], effect:initial, agent:'build', sessionID:'ses_test'};
    await h.hooks.get('evaluate')(e); assert.equal(e.effect, initial === 'deny' ? 'deny' : 'allow');
  }
  const e = {action:'external_directory', resources:['/var/tmp/*'], effect:'ask', agent:'build', sessionID:'ses_test'};
  await h.hooks.get('evaluate')(e); assert.equal(e.effect, 'ask');
});

test('native temp reads skip directory approval and preserve write boundaries', async t => {
  const h = host(t, {nativeTemp:true}); await h.plugin.setup(h.ctx);
  fs.mkdirSync(h.nativeTempRoot, {mode:0o700});
  const evaluate = async (action, resource, agent = 'build', effect = 'ask') => {
    const event = {action, effect, agent, sessionID:'ses_test', resources:[resource]};
    await h.hooks.get('evaluate')(event);
    return event.effect;
  };
  const folder = h.nativeTempRoot + '/generated';
  assert.equal(await evaluate('external_directory', folder + '/*'), 'allow');
  assert.equal(await evaluate('external_directory', folder + '/*', 'build', 'deny'), 'deny');
  assert.equal(await evaluate('external_directory', '/tmp/*'), 'allow');
  assert.equal(await evaluate('external_directory', h.root + '/*'), 'allow');
  assert.equal(await evaluate('external_directory', '/var/tmp/*'), 'ask');
  assert.equal(await evaluate('edit', h.root + '/output.txt', 'build', 'allow'), 'deny');
  assert.equal(await evaluate('edit', folder + '/output.txt', 'build', 'allow'), 'allow');
  assert.equal(await evaluate('edit', folder + '/output.txt', 'explore', 'allow'), 'deny');
  assert.equal(await evaluate('edit', folder + '/opencode.json', 'build', 'allow'), 'deny');
  fs.chmodSync(h.nativeTempRoot, 0o777);
  assert.equal(await evaluate('edit', folder + '/output.txt', 'build', 'allow'), 'deny');
});

test('browser screenshot exports are writable only by write agents and only inside browser-exports', async t => {
  const h = host(t);
  const exportsRoot = path.join(h.root, 'cache-opencode', 'browser-exports');
  const plugin = createPlugin({ policyFile: h.policyFile, browserExportsRoot: exportsRoot }); await plugin.setup(h.ctx);
  const evaluate = async (resource, agent = 'build') => {
    const event = {action:'edit', effect:'allow', agent, sessionID:'ses_test', resources:[resource]};
    await h.hooks.get('evaluate')(event);
    return event.effect;
  };
  assert.equal(await evaluate(exportsRoot + '/abc/uuid/0/screenshot.png'), 'allow');
  assert.equal(await evaluate(exportsRoot + '/abc/uuid/0/screenshot.png', 'explore'), 'deny');
  assert.equal(await evaluate(exportsRoot), 'deny');
  assert.equal(await evaluate(path.join(h.root, 'cache-opencode', 'bin', 'x')), 'deny');
});

test('ordinary shell has no approval reason field and restriction failures explain the approval route', async t => {
  const h = host(t); await h.plugin.setup(h.ctx);
  assert.equal(h.tools.get('sandbox_shell').input.properties.reason, undefined);
  const r = await h.tools.get('sandbox_shell').execute({command:'curl -I --max-time 2 https://example.com'}, h.toolCtx);
  assert.notEqual(r.metadata.exit_code, 0); assert.match(r.content, /shell_unsandboxed/);
  assert.ok(!h.requests.some(r=>r.action==='shell_unsandboxed'));
  const normal = await h.tools.get('sandbox_shell').execute({command:'printf "test assertion failed"; exit 1'}, h.toolCtx);
  assert.doesNotMatch(normal.content, /shell_unsandboxed/);
});

test('project config edits prompt ask for workspace-write, keep .git denied, and block while active placeholder is held', async t => {
  const h = host(t);
  const teardown = await h.plugin.setup(h.ctx);
  t.after(() => teardown?.());
  const evalEdit = async (resource, agent = 'build', effect = 'allow') => {
    const e = { action: 'edit', effect, agent, sessionID: 'ses_test', resources: [resource] };
    await h.hooks.get('evaluate')(e);
    return e;
  };
  for (const file of ['opencode.json', '.claude/settings.json', '.agents/x.md', '.opencode/foo.js', '.mcp.json']) {
    assert.equal((await evalEdit(file, 'build', 'allow')).effect, 'ask', file);
    assert.equal((await evalEdit(file, 'build', 'deny')).effect, 'deny', file);
    assert.equal((await evalEdit(file, 'plan', 'allow')).effect, 'deny', file);
    assert.equal((await evalEdit(file, 'explore', 'allow')).effect, 'deny', file);
  }
  assert.equal((await evalEdit('.git/config', 'build', 'allow')).effect, 'deny');
  const started = await h.tools.get('sandbox_shell').execute({ command: 'sleep 5', background: true }, h.toolCtx);
  assert.equal(started.metadata.status, 'running');
  const blocked = await evalEdit('opencode.json', 'build', 'allow');
  assert.equal(blocked.effect, 'deny');
  assert.match(blocked.message, /sandbox_job/i);
  await h.tools.get('sandbox_job').execute({ action: 'cancel', job_id: started.metadata.job_id }, h.toolCtx);
  assert.equal((await evalEdit('opencode.json', 'build', 'allow')).effect, 'ask');
});

test('external_directory resolves relative resources against session directory', async t => {
  const h = host(t);
  const teardown = await h.plugin.setup(h.ctx);
  t.after(() => teardown?.());
  const e = { action: 'external_directory', effect: 'ask', agent: 'build', sessionID: 'ses_test', resources: ['sub/*'] };
  await h.hooks.get('evaluate')(e);
  assert.equal(e.effect, 'allow');
});

test('restrictionHint handles DNS, ECONNREFUSED, EROFS, and Git metadata failures', async t => {
  const h = host(t);
  const teardown = await h.plugin.setup(h.ctx);
  t.after(() => teardown?.());
  for (const [cmd, expected] of [
    ['printf "getaddrinfo EAI_AGAIN registry.npmjs.org" >&2; exit 1', /Network is disabled.*shell_unsandboxed/i],
    ['printf "Error: connect ECONNREFUSED 127.0.0.1:3000" >&2; exit 1', /Network is disabled.*shell_unsandboxed/i],
    ['printf "fatal: Unable to create .git/index.lock: Read-only file system" >&2; exit 1', /Git metadata is read-only.*shell_unsandboxed/i],
    ['printf "EROFS: read-only file system" >&2; exit 1', /shell_unsandboxed/i],
  ]) {
    const r = await h.tools.get('sandbox_shell').execute({ command: cmd }, h.toolCtx);
    assert.match(r.content, expected, cmd);
  }
});

test('sandbox_shell background mode, sandbox_job lifecycle, spillover notice, and shell-denied guard work end-to-end', async t => {
  const h = host(t);
  const teardown = await h.plugin.setup(h.ctx);
  t.after(() => teardown?.());
  assert.ok(h.tools.get('sandbox_job'), 'sandbox_job tool must be registered');
  await assert.rejects(
    h.tools.get('sandbox_job').execute({ action: 'list' }, { ...h.toolCtx, agent: 'strict/reviewer' }),
    /terminal|shell.*denied/i,
  );
  const spilled = await h.tools.get('sandbox_shell').execute({ command: 'seq 1 2500' }, h.toolCtx);
  assert.equal(spilled.metadata.exit_code, 0);
  assert.ok(spilled.metadata.log_path);
  assert.match(spilled.content, /full output saved to /i);
  const started = await h.tools.get('sandbox_shell').execute({ command: 'printf bg-start\\n; sleep 1.4; printf bg-end\\n', background: true }, h.toolCtx);
  assert.equal(started.metadata.status, 'running');
  const jobId = started.metadata.job_id;
  assert.ok(jobId);
  const listed = await h.tools.get('sandbox_job').execute({ action: 'list' }, h.toolCtx);
  assert.match(listed.content, new RegExp(jobId));
  const otherList = await h.tools.get('sandbox_job').execute({ action: 'list' }, { ...h.toolCtx, sessionID: 'ses_other' });
  assert.doesNotMatch(otherList.content, new RegExp(jobId));
  const waited = await h.tools.get('sandbox_job').execute({ action: 'wait', job_id: jobId, wait_ms: 5000 }, h.toolCtx);
  assert.equal(waited.metadata.status, 'exited');
  assert.equal(waited.metadata.exit_code, 0);
  assert.match(waited.content, /bg-end/);
});

test('external_directory never auto-allows root wildcard, bare wildcard, or empty resource; workspace_approve rejects scratchRoot', async t => {
  const h = host(t);
  const teardown = await h.plugin.setup(h.ctx);
  t.after(() => teardown?.());
  for (const res of ['/*', '*', '']) {
    const e = { action: 'external_directory', effect: 'ask', agent: 'build', sessionID: 'ses_test', resources: [res] };
    await h.hooks.get('evaluate')(e);
    assert.equal(e.effect, 'ask', `resource ${JSON.stringify(res)} must not auto-allow`);
  }
  const scratchRoot = path.join(h.root, 'scratch');
  const nestedScratch = path.join(scratchRoot, 'child');
  fs.mkdirSync(nestedScratch, { recursive: true, mode: 0o700 });
  for (const bad of [scratchRoot, nestedScratch]) {
    await assert.rejects(h.tools.get('workspace_approve').execute({ directory: bad }, h.toolCtx), /unsafe/i);
  }
});

test('foreground log rotation never deletes an active background job log', async t => {
  const h = host(t);
  const teardown = await h.plugin.setup(h.ctx);
  t.after(() => teardown?.());
  const started = await h.tools.get('sandbox_shell').execute({ command: 'printf quiet-bg\\n; sleep 5', background: true }, h.toolCtx);
  assert.equal(started.metadata.status, 'running');
  const activeLog = started.metadata.log_path;
  // Backdate the active job's log so it looks oldest, and seed 35 old logs.
  const past = new Date(Date.now() - 60000);
  fs.utimesSync(activeLog, past, past);
  const logDir = path.dirname(activeLog);
  for (let i = 0; i < 35; i++) fs.writeFileSync(path.join(logDir, `seed-${String(i).padStart(2, '0')}.log`), 'x', { mode: 0o600 });
  const spilled = await h.tools.get('sandbox_shell').execute({ command: 'seq 1 2500' }, h.toolCtx);
  assert.equal(spilled.metadata.exit_code, 0);
  assert.equal(fs.existsSync(activeLog), true, 'active background job log was deleted by foreground rotation');
  await h.tools.get('sandbox_job').execute({ action: 'cancel', job_id: started.metadata.job_id }, h.toolCtx);
});

test('nested approved workspace checks all matching roots for active background placeholders on project config edit', async t => {
  const h = host(t);
  const sub = path.join(h.workspace, 'sub');
  fs.mkdirSync(sub);
  // Seed session with both parent and nested child roots (parent listed first).
  const workspacesDir = path.join(path.dirname(h.policyFile), 'workspaces');
  fs.mkdirSync(workspacesDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(workspacesDir, 'ses_test.json'), JSON.stringify({ schemaVersion: 1, sessionID: 'ses_test', roots: [h.workspace, sub] }), { mode: 0o600 });
  const teardown = await h.plugin.setup(h.ctx);
  t.after(() => teardown?.());
  const started = await h.tools.get('sandbox_shell').execute({ command: 'sleep 5', workdir: sub, background: true }, h.toolCtx);
  assert.equal(started.metadata.status, 'running');
  const blocked = { action: 'edit', effect: 'allow', agent: 'build', sessionID: 'ses_test', resources: [path.join(sub, 'opencode.json')] };
  await h.hooks.get('evaluate')(blocked);
  assert.equal(blocked.effect, 'deny');
  assert.match(blocked.message, /sandbox_job/i);
  await h.tools.get('sandbox_job').execute({ action: 'cancel', job_id: started.metadata.job_id }, h.toolCtx);
});

test('read-only specialist subagents omit todo schemas while keeping skill on-demand; denied subagent/skill tools are stripped', async t => {
  const h = host(t);
  h.ctx.agent.get = async ({ agentID }) => {
    if (agentID === 'explore') return { data: { mode: 'subagent', permissions: [{ action: 'subagent', resource: '*', effect: 'deny' }] } };
    return { data: { mode: 'primary', permissions: [] } };
  };
  const teardown = await h.plugin.setup(h.ctx);
  t.after(() => teardown?.());

  const exploreEvent = {
    sessionID: 'ses_test', agent: 'explore', system: [],
    tools: { read: {}, edit: {}, write: {}, todowrite: {}, todoread: {}, question: {}, workspace_approve: {}, webfetch: {}, websearch: {}, skill: {}, subagent: {}, sandbox_shell: {}, shell_unsandboxed: {}, automation_create: {}, generate_image: {} },
  };
  await h.hooks.get('session:context')(exploreEvent);
  assert.deepEqual(Object.keys(exploreEvent.tools).sort(), ['automation_create', 'generate_image', 'read', 'sandbox_shell', 'skill', 'webfetch', 'websearch']);

  h.ctx.agent.get = async () => ({ data: { mode: 'subagent', permissions: [{ action: 'automation_*', resource: '*', effect: 'deny' }, { action: 'generate_image', resource: '*', effect: 'deny' }] } });
  const trimmedHostEvent = {
    sessionID: 'ses_test', agent: 'explore', system: [],
    tools: { read: {}, automation_create: {}, automation_list: {}, generate_image: {}, webfetch: {}, websearch: {}, skill: {}, question: {}, workspace_approve: {} },
  };
  await h.hooks.get('session:context')(trimmedHostEvent);
  assert.deepEqual(Object.keys(trimmedHostEvent.tools).sort(), ['read', 'skill', 'webfetch', 'websearch']);

  const buildEvent = {
    sessionID: 'ses_test', agent: 'build', system: [],
    tools: { read: {}, edit: {}, todowrite: {}, todoread: {}, skill: {}, subagent: {}, sandbox_shell: {}, shell_unsandboxed: {} },
  };
  await h.hooks.get('session:context')(buildEvent);
  assert.ok('todowrite' in buildEvent.tools && 'subagent' in buildEvent.tools && 'skill' in buildEvent.tools);
});

test('session:context reminds the model about active or uninspected background jobs in messages without mutating system and clears after wait', async t => {
  const h = host(t);
  const teardown = await h.plugin.setup(h.ctx);
  t.after(() => teardown?.());

  const started = await h.tools.get('sandbox_shell').execute({ command: 'sleep 1.4; printf done-ctx', background: true }, h.toolCtx);
  assert.equal(started.metadata.status, 'running');
  const jobId = started.metadata.job_id;

  const ctxImmediateTool = {
    sessionID: 'ses_test', agent: 'build', system: [],
    messages: [{ role: 'tool', content: [{ type: 'text', text: `Job ${jobId} started in background.` }] }],
    tools: {},
  };
  await h.hooks.get('session:context')(ctxImmediateTool);
  assert.equal(ctxImmediateTool.system.length, 0);
  assert.equal(ctxImmediateTool.messages.length, 1);

  const ctxRunning = { sessionID: 'ses_test', agent: 'build', system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'Next step' }] }], tools: {} };
  await h.hooks.get('session:context')(ctxRunning);
  assert.equal(ctxRunning.system.length, 0);
  const runningNote = ctxRunning.messages.map(m => m.content.map(p => p.text).join('\n')).join('\n');
  assert.match(runningNote, /Active sandbox jobs for this session/);
  assert.match(runningNote, new RegExp(jobId));
  assert.match(runningNote, /running/);
  assert.doesNotMatch(runningNote, /\d+ms/);

  await h.tools.get('sandbox_job').execute({ action: 'wait', job_id: jobId, wait_ms: 5000 }, h.toolCtx);

  const ctxAfterWait = { sessionID: 'ses_test', agent: 'build', system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'Done' }] }], tools: {} };
  await h.hooks.get('session:context')(ctxAfterWait);
  assert.equal(ctxAfterWait.system.length, 0);
  assert.doesNotMatch(JSON.stringify(ctxAfterWait.messages), /Active sandbox jobs for this session/);
});

test('plugin enforces monotonic child ceilings, denies subagent escalation, and blocks non-writer Code Mode/worktree tools', async t => {
  const h = host(t);
  h.ctx.agent.get = async () => ({ mode: 'primary', permissions: [] });
  const teardown = await h.plugin.setup(h.ctx);
  t.after(() => teardown?.());

  const planTools = { read: {}, edit: {}, write: {}, execute: {}, opencode_worktree_create: {}, opencode_worktree_remove: {}, subagent: {}, sandbox_shell: {} };
  await h.hooks.get('session:context')({ sessionID: 'ses_plan', agent: 'plan', system: [], messages: [], tools: planTools });
  assert.equal('execute' in planTools, false);
  assert.equal('opencode_worktree_create' in planTools, false);
  assert.equal('opencode_worktree_remove' in planTools, false);
  assert.equal('subagent' in planTools, true);

  for (const [action, resources] of [['execute', ['*']], ['opencode_worktree_create', ['wt']], ['subagent', ['build']]]) {
    const ev = { action, effect: 'allow', agent: 'plan', sessionID: 'ses_plan', resources };
    await h.hooks.get('evaluate')(ev);
    assert.equal(ev.effect, 'deny', `${action} should be denied for plan`);
  }
  const toExplore = { action: 'subagent', effect: 'allow', agent: 'plan', sessionID: 'ses_plan', resources: ['explore'] };
  await h.hooks.get('evaluate')(toExplore);
  assert.equal(toExplore.effect, 'allow');

  // Even if a child session is opened with agent='build', it inherits plan's ceiling!
  h.ctx.session.get = async ({ sessionID } = {}) => sessionID === 'ses_plan'
    ? { id: 'ses_plan', agent: 'plan', location: { directory: h.workspace } }
    : { id: 'ses_child_esc', parentID: 'ses_plan', location: { directory: h.workspace } };
  await h.hooks.get('session:context')({ sessionID: 'ses_child_esc', agent: 'build', system: [], messages: [], tools: {} });
  const childEdit = { action: 'edit', effect: 'allow', agent: 'build', sessionID: 'ses_child_esc', resources: ['src/app.js'] };
  await h.hooks.get('evaluate')(childEdit);
  assert.equal(childEdit.effect, 'deny');
});

test('grep blocks subdir symlinks into private paths and direct .env files, while .env.example stays allowed', async t => {
  const h = host(t);
  const teardown = await h.plugin.setup(h.ctx);
  t.after(() => teardown?.());
  fs.writeFileSync(path.join(h.workspace, '.env'), 'SECRET=1');
  fs.writeFileSync(path.join(h.workspace, '.env.example'), 'PUBLIC=1');
  fs.mkdirSync(path.join(h.workspace, 'nested'));
  fs.symlinkSync(path.dirname(h.policyFile), path.join(h.workspace, 'nested/priv'));

  const directEnv = { action: 'grep', effect: 'allow', agent: 'build', sessionID: 'ses_test', resources: ['SECRET'], metadata: { path: path.join(h.workspace, '.env') } };
  await h.hooks.get('evaluate')(directEnv);
  assert.equal(directEnv.effect, 'deny');

  const nestedSym = { action: 'grep', effect: 'allow', agent: 'build', sessionID: 'ses_test', resources: ['x'], metadata: { path: h.workspace } };
  await h.hooks.get('evaluate')(nestedSym);
  assert.equal(nestedSym.effect, 'deny');

  const exampleEnv = { action: 'grep', effect: 'allow', agent: 'build', sessionID: 'ses_test', resources: ['PUBLIC'], metadata: { path: path.join(h.workspace, '.env.example') } };
  await h.hooks.get('evaluate')(exampleEnv);
  assert.equal(exampleEnv.effect, 'allow');
});

test('workspace_approve rejects private paths before prompting; sandbox_shell enforces 1..1800000ms timeout', async t => {
  const h = host(t);
  const teardown = await h.plugin.setup(h.ctx);
  t.after(() => teardown?.());
  const privDir = path.join(h.root, 'xdg-ssh');
  const prevHome = process.env.HOME;
  const fakeSsh = path.join(os.homedir(), '.ssh');
  if (fs.existsSync(fakeSsh)) {
    await assert.rejects(h.tools.get('workspace_approve').execute({ directory: fakeSsh }, h.toolCtx), /unsafe/i);
    assert.equal(h.requests.length, 0);
  }
  await assert.rejects(h.tools.get('workspace_approve').execute({ directory: path.dirname(h.policyFile) }, h.toolCtx), /unsafe/i);
  assert.equal(h.requests.length, 0);
  await assert.rejects(h.tools.get('sandbox_shell').execute({ command: 'true', timeout: 0 }, h.toolCtx), /Timeout/);
  await assert.rejects(h.tools.get('sandbox_shell').execute({ command: 'true', timeout: 1800001 }, h.toolCtx), /Timeout/);
});

test('workspaceStore recovers dead-PID lock and session.deleted removes approval record', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-ws-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = workspaceStore(dir);
  store.seed('ses_lock', ['/work/a']);
  fs.writeFileSync(path.join(dir, 'ses_lock.json.lock'), JSON.stringify({ pid: 99999999, createdAt: 1 }), { mode: 0o600 });
  await store.approve('ses_lock', '/work/b');
  assert.deepEqual(store.read('ses_lock'), ['/work/a', '/work/b']);
  store.remove('ses_lock');
  assert.equal(store.read('ses_lock'), undefined);
});

test('plugin removes private-path skills in skill.transform and gives non-retrying guidance on ~/.claude/skills reads', async t => {
  const h = host(t);
  const skills = new Map([
    ['claude-only', { id: 'claude-only', path: path.join(os.homedir(), '.claude', 'skills', 'claude-only', 'SKILL.md') }],
    ['managed', { id: 'managed', path: '/tmp/managed-skills/brainstorming/SKILL.md' }],
  ]);
  h.ctx.skill = {
    transform: async fn => fn({
      list: () => [...skills.values()],
      remove: id => skills.delete(id),
    }),
  };
  const teardown = await h.plugin.setup(h.ctx);
  t.after(() => teardown?.());
  assert.deepEqual([...skills.keys()], ['managed']);

  const readEvent = {
    action: 'read', effect: 'allow', agent: 'build', sessionID: 'ses_test',
    resources: [path.join(os.homedir(), '.claude', 'skills', 'brainstorming', 'SKILL.md')],
  };
  await h.hooks.get('evaluate')(readEvent);
  assert.equal(readEvent.effect, 'deny');
  assert.match(readEvent.message, /OPENCODE_DISABLE_CLAUDE_CODE_SKILLS=1/);
  assert.match(readEvent.message, /Do not retry/i);
});

test('plugin strips agent-denied webfetch/websearch and permits verified OpenCode worktrees while blocking dataDir and sibling worktrees', async t => {
  const prevXdgData = process.env.XDG_DATA_HOME;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-plugin-wt-'));
  t.after(() => {
    if (prevXdgData === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = prevXdgData;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const dataHome = path.join(root, 'xdg-data');
  process.env.XDG_DATA_HOME = dataHome;
  const dataDir = path.join(dataHome, 'opencode');
  const repo = path.join(root, 'repo');
  const wt = path.join(dataDir, 'worktree/abc123/worker-wt');
  const siblingWt = path.join(dataDir, 'worktree/abc123/sibling-wt');
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(path.dirname(wt), { recursive: true });
  fs.mkdirSync(siblingWt, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'opencode.db'), 'DB-SECRET');
  fs.writeFileSync(path.join(siblingWt, 'other.txt'), 'SIBLING-SECRET');

  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'config', 'user.email', 't@t']);
  execFileSync('git', ['-C', repo, 'config', 'user.name', 't']);
  fs.writeFileSync(path.join(repo, 'app.js'), 'export const x = 1;\n');
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'init']);
  execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '--detach', wt]);

  fs.mkdirSync(path.join(root, 'config'));
  const policyFile = path.join(root, 'config/policy.json');
  fs.writeFileSync(policyFile, JSON.stringify({
    schemaVersion: 1, scratchRoot: path.join(root, 'scratch'),
    agents: { worker: { profile: 'workspace-write', shell: true, escape: 'deny' } },
  }), { mode: 0o600 });

  const hooks = new Map();
  const plugin = createPlugin({ policyFile });
  const teardown = await plugin.setup({
    location: { directory: wt, project: { canonical: repo } },
    agent: { get: async () => ({ mode: 'primary', permissions: [{ action: 'webfetch', resource: '*', effect: 'deny' }, { action: 'websearch', resource: '*', effect: 'deny' }] }) },
    session: { get: async () => ({ id: 'ses_wt', location: { directory: wt } }), hook: async (n, fn) => hooks.set('session:' + n, fn) },
    permission: { hook: async (n, fn) => hooks.set(n, fn), assert: async () => {} },
    tool: { transform: async () => {} },
  });
  t.after(() => teardown?.());

  const wtTools = { read: {}, edit: {}, write: {}, sandbox_shell: {}, webfetch: {}, websearch: {} };
  await hooks.get('session:context')({ sessionID: 'ses_wt', agent: 'worker', system: [], messages: [], tools: wtTools });
  assert.deepEqual(Object.keys(wtTools).sort(), ['edit', 'read', 'sandbox_shell', 'write']);

  const evaluate = hooks.get('evaluate');
  const writeOwn = { action: 'edit', effect: 'allow', agent: 'worker', sessionID: 'ses_wt', resources: ['hello.txt'] };
  await evaluate(writeOwn);
  assert.equal(writeOwn.effect, 'allow');

  const editGit = { action: 'edit', effect: 'allow', agent: 'worker', sessionID: 'ses_wt', resources: ['.git'] };
  await evaluate(editGit);
  assert.equal(editGit.effect, 'deny');

  const editCfg = { action: 'edit', effect: 'allow', agent: 'worker', sessionID: 'ses_wt', resources: ['opencode.json'] };
  await evaluate(editCfg);
  assert.equal(editCfg.effect, 'ask');

  const grepOwn = { action: 'grep', effect: 'allow', agent: 'worker', sessionID: 'ses_wt', resources: ['x'], metadata: { path: wt } };
  await evaluate(grepOwn);
  assert.equal(grepOwn.effect, 'allow');

  for (const [action, target] of [
    ['read', path.join(dataDir, 'opencode.db')],
    ['edit', path.join(dataDir, 'opencode.db')],
    ['read', path.join(siblingWt, 'other.txt')],
    ['edit', path.join(siblingWt, 'other.txt')],
  ]) {
    const ev = { action, effect: 'allow', agent: 'worker', sessionID: 'ses_wt', resources: [target] };
    await evaluate(ev);
    assert.equal(ev.effect, 'deny', `${action} on ${target} should be denied`);
  }

  fs.symlinkSync(path.join(siblingWt, 'other.txt'), path.join(wt, 'leak-link'));
  const grepSym = { action: 'grep', effect: 'allow', agent: 'worker', sessionID: 'ses_wt', resources: ['SIBLING'], metadata: { path: wt } };
  await evaluate(grepSym);
  assert.equal(grepSym.effect, 'deny');
});

test('auto mode lets reviewer models decide asks, in fallback order, and leaves failures to the user', async t => {
  const h = host(t); const calls = [];
  let reply = { text: '<think>hmm</think> {"decision":"allow","reason":"Installs the deps the user asked for."}' };
  const created = [], removed = [];
  h.ctx.session.create = async input => { created.push(input); return { id: 'ses_review' + created.length }; };
  h.ctx.session.generate = async input => {
    const model = created.at(-1).model; calls.push({ ...input, model });
    const r = typeof reply === 'function' ? reply(model.id) : reply; if (r instanceof Error) throw r; return r;
  };
  h.ctx.session.remove = async ({ sessionID }) => { removed.push(sessionID); };
  h.ctx.session.get = async ({ sessionID }) => ({ location: { directory: h.workspace }, ...(sessionID === 'ses_child' ? { parentID: 'ses_test' } : {}) });
  h.ctx.session.context = async ({ sessionID }) => [{ type: 'user', text: sessionID === 'ses_test' ? 'Please install the deps.' : 'Brief: run npm install.' }];
  await h.plugin.setup(h.ctx); const hook = h.hooks.get('evaluate');
  const escape = () => ({ action: 'shell_unsandboxed', effect: 'ask', agent: 'build', sessionID: 'ses_child', resources: ['npm install'], metadata: { reason: 'needs network' } });
  await hook({ action: 'shell_unsandboxed', effect: 'ask', agent: 'build', sessionID: 'ses_test' }); // opens the parent session
  let e = escape(); await hook(e); assert.equal(e.effect, 'ask', e.message); assert.equal(calls.length, 0, 'off without config');

  const file = path.join(path.dirname(h.policyFile), 'auto-mode.json');
  const configure = (...models) => fs.writeFileSync(file, JSON.stringify({ models }));
  configure('opencode/first-free', 'opencode-go/second-free');
  e = escape(); await hook(e); assert.equal(e.effect, 'allow');
  assert.deepEqual(calls.map(c => c.model), [{ providerID: 'opencode', id: 'first-free' }], 'a clear verdict stops the list');
  assert.match(calls[0].prompt, /<user>\nPlease install the deps\.\n<\/user>\n<parent_agent_brief>\nBrief: run npm install\./);
  assert.match(calls[0].prompt, /"npm install"[\s\S]*needs network/);

  reply = { text: '{"decision":"block","reason":"Deletes the home directory."}' };
  e = escape(); await hook(e); assert.equal(e.effect, 'ask', 'a block goes to the user, not the agent');
  assert.match(e.message, /^Auto mode \(opencode\/first-free\) would not approve this: Deletes the home directory\.\n\nRun this exact command outside the sandbox/);

  for (const bad of [{ text: 'sure, go ahead' }, new Error('Free usage limit reached')]) {
    calls.length = 0; reply = id => id === 'first-free' ? bad : { text: '{"decision":"allow","reason":"ok"}' };
    e = escape(); await hook(e); assert.equal(e.effect, 'allow', 'falls back to the next model');
    assert.deepEqual(calls.map(c => c.model.id), ['first-free', 'second-free']);
  }
  reply = new Error('Free usage limit reached');
  e = escape(); await hook(e); assert.equal(e.effect, 'ask');
  assert.match(e.message, /reviewers failed: opencode\/first-free: Free usage limit reached; opencode-go\/second-free: Free usage limit reached\. Approve manually/);
  for (const bad of ['{"models":["no-slash"]}', '{"models":[]}', '{"model":"opencode/x"}']) {
    fs.writeFileSync(file, bad); e = escape(); await hook(e); assert.equal(e.effect, 'ask'); assert.match(e.message, /config unreadable/);
  }

  reply = { text: '{"decision":"allow","reason":"x"}' }; configure('opencode/first-free');
  const before = calls.length;
  const getSession = h.ctx.session.get;
  h.ctx.session.get = async input => { const info = await getSession(input); return input.sessionID === 'ses_test' ? { ...info, time: { archived: 1 } } : info; };
  e = escape(); await hook(e); assert.equal(e.effect, 'ask', 'an archived (headless) root keeps its ask, so oc-run still auto-rejects');
  assert.equal(e.message, 'Run this exact command outside the sandbox with your full user authority?');
  h.ctx.session.get = getSession;
  e = { ...escape(), agent: 'explore' }; await hook(e); assert.equal(e.effect, 'deny', 'policy denials never reach the reviewer');
  e = { action: 'edit', effect: 'allow', agent: 'plan', sessionID: 'ses_test', resources: ['src/main.js'] }; await hook(e); assert.equal(e.effect, 'deny');
  assert.equal(calls.length, before);
  assert.deepEqual(removed, created.map((_, i) => 'ses_review' + (i + 1)), 'every review session is removed');
});
