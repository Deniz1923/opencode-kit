import upstream from './upstream/.opencode/plugins/superpowers.js';
import { deniedAction, workflowPermissions } from '../../workflow-policy.mjs';

// A prompt opt-in, not a permission grant. Other authors' Build agents keep
// their existing workflow unless they deliberately adopt this policy.
const proportionalWorkflow = 'Use a workflow proportional to the task.';
// Upstream injects its bootstrap into all three request shapes; gate them alike so their cached prefixes match.
const requestHooks = ['context', 'compaction', 'generate'];

function adaptToolMapping(event) {
  const hasEscape = !event.tools || 'shell_unsandboxed' in event.tools;
  const shellMapping = hasEscape
    ? '- Run shell commands → `sandbox_shell` (`command`, `workdir`, `timeout`, `background`) and monitor background jobs with `sandbox_job`; use `shell_unsandboxed` only with user approval when a sandbox boundary blocks required access'
    : '- Run shell commands → `sandbox_shell` (`command`, `workdir`, `timeout`, `background`) and monitor background jobs with `sandbox_job`';
  for (const message of event.messages ?? []) {
    if (message.role !== 'user' || !Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (part?.type !== 'text' || typeof part.text !== 'string' || !part.text.includes('**Tool Mapping for OpenCode:**')) continue;
      part.text = part.text
        .replace(
          '- Run shell commands → `shell` (`command`, `workdir`, `timeout`, `background`)',
          shellMapping,
        )
        .replace('and `shell` for deletion', 'and `sandbox_shell` for deletion');
    }
  }
}

export function createSuperpowersAdapter(plugin) {
  return {
    ...plugin,
    async setup(ctx) {
      const childSessions = new Map();
      const cacheChild = (sessionID, isChild) => {
        if (childSessions.size >= 512) {
          let drop = 128;
          for (const k of childSessions.keys()) { if (drop-- <= 0) break; childSessions.delete(k); }
        }
        childSessions.set(sessionID, isChild);
      };
      const session = new Proxy(ctx.session, {
        get(target, key) {
          if (key === 'hook') return (name, callback, ...options) => target.hook(name,
            !requestHooks.includes(name) ? callback : async event => {
              let agentMeta;
              try {
                const result = await ctx.agent.get({ agentID: event.agent });
                agentMeta = result?.data ?? result;
              } catch { /* Without agent metadata, retain upstream behavior. */ }
              // Subagents and child sessions receive bounded briefs from their parent;
              // skip the automatic startup dispatcher while keeping skills on-demand.
              if (agentMeta?.mode === 'subagent') return;
              if (event.sessionID && typeof ctx.session?.get === 'function') {
                if (childSessions.has(event.sessionID)) {
                  if (childSessions.get(event.sessionID)) return;
                } else {
                  try {
                    const current = await ctx.session.get({ sessionID: event.sessionID });
                    const record = current?.data ?? current;
                    if (record && typeof record === 'object') {
                      const isChild = Boolean(record.parentID);
                      cacheChild(event.sessionID, isChild);
                      if (isChild) return;
                    }
                  } catch { /* Ignore if session lookup is unavailable. */ }
                }
              }
              if (['build', 'worker'].includes(event.agent?.split('/').at(-1))) {
                const system = agentMeta?.system;
                if (typeof system === 'string' && system.split('\n').some(line => line.trim() === proportionalWorkflow)) return;
              }
              if (event.agent?.split('/').at(-1) === 'chat') {
                const rules = agentMeta?.permissions ?? await workflowPermissions(ctx, event.agent);
                if (deniedAction(rules, 'skill') && deniedAction(rules, 'subagent')) return;
              }
              const result = await callback(event);
              adaptToolMapping(event);
              return result;
            }, ...options);
          const value = Reflect.get(target, key, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const adapted = new Proxy(ctx, { get: (target, key) => key === 'session' ? session : Reflect.get(target, key, target) });
      return plugin.setup(adapted);
    },
  };
}

export default createSuperpowersAdapter(upstream);
