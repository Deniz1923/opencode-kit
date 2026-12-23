import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const PLANNING_ROOTS = ['docs/superpowers/specs', 'docs/superpowers/plans'];
export const GIT_RESERVED = new Set(['.git']);
export const CONFIG_RESERVED = new Set(['.opencode', '.agents', '.claude', '.mcp.json', 'opencode.json', 'opencode.jsonc']);
const modes = new Set(['read-only', 'planner', 'workspace-write']);
const PROFILE_RANK = { 'read-only': 0, planner: 1, 'workspace-write': 2 };
const reserved = new Set([...GIT_RESERVED, ...CONFIG_RESERVED]);
export function inside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith('../') && !path.isAbsolute(rel));
}
export function planningRoot(value) {
  if (typeof value !== 'string' || !value || path.isAbsolute(value) || /[\0\r\n\\]/.test(value) || value.split('/').some(p => !p || p === '.' || p === '..' || reserved.has(p))) {
    throw new Error('Invalid or unsafe planning root');
  }
  return value;
}
export function validateAccess(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !modes.has(raw.profile)) throw new Error('Invalid agent access policy');
  if (raw.escape !== undefined && !['ask', 'deny'].includes(raw.escape)) throw new Error('Invalid escape policy');
  if (raw.shell !== undefined && typeof raw.shell !== 'boolean') throw new Error('Invalid shell policy');
  const roots = raw.profile === 'planner' ? (raw.planningRoots ?? PLANNING_ROOTS) : [];
  if (!Array.isArray(roots)) throw new Error('Invalid planning roots');
  return { profile: raw.profile, shell: raw.shell ?? true, escape: raw.escape ?? 'deny', planningRoots: roots.map(planningRoot) };
}
export function exceedsAccess(target, ceiling) {
  if (!ceiling) return false;
  if (PROFILE_RANK[target.profile] > PROFILE_RANK[ceiling.profile]) return true;
  if (Boolean(target.shell) && !ceiling.shell) return true;
  if (target.escape === 'ask' && ceiling.escape !== 'ask') return true;
  if (target.profile === 'planner' && ceiling.profile === 'planner') {
    const cover = (r, list) => list.some(c => inside(path.posix.join('/', r), path.posix.join('/', c)));
    if ((target.planningRoots ?? []).some(r => !cover(r, ceiling.planningRoots ?? []))) return true;
  }
  return false;
}
export function intersectAccess(base, ceiling) {
  if (!ceiling) return base;
  const rank = Math.min(PROFILE_RANK[base.profile], PROFILE_RANK[ceiling.profile]);
  const profile = rank === 2 ? 'workspace-write' : rank === 1 ? 'planner' : 'read-only';
  const shell = Boolean(base.shell && ceiling.shell);
  const escape = base.escape === 'ask' && ceiling.escape === 'ask' ? 'ask' : 'deny';
  let planningRoots = [];
  if (profile === 'planner') {
    if (base.profile === 'planner' && ceiling.profile === 'planner') {
      const cover = (r, list) => list.some(c => inside(path.posix.join('/', r), path.posix.join('/', c)));
      const a = (base.planningRoots ?? []).filter(r => cover(r, ceiling.planningRoots ?? []));
      const b = (ceiling.planningRoots ?? []).filter(r => cover(r, base.planningRoots ?? []));
      planningRoots = [...new Set([...a, ...b])];
    } else {
      planningRoots = [...(base.profile === 'planner' ? base.planningRoots : ceiling.planningRoots ?? [])];
    }
  }
  return { profile, shell, escape, planningRoots };
}
export function validatePolicy(input) {
  if (input?.schemaVersion !== 1 || !input.agents || Array.isArray(input.agents)) throw new Error('Invalid kit policy schema');
  const scratchRoot = input.scratchRoot ?? '/tmp/opencode/sandbox';
  if (!path.isAbsolute(scratchRoot) || /[\0\r\n]/.test(scratchRoot) || ['/', os.homedir(), '/tmp', '/run'].includes(path.resolve(scratchRoot))) throw new Error('Invalid policy scratch root');
  const agents = Object.create(null);
  for (const [id, raw] of Object.entries(input.agents)) {
    if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(id)) throw new Error('Invalid agent policy: ' + id);
    try { agents[id] = validateAccess(raw); }
    catch (error) { throw error.message === 'Invalid agent access policy' ? new Error('Invalid agent policy: ' + id) : error; }
  }
  return { schemaVersion: 1, scratchRoot: path.resolve(scratchRoot), agents };
}
export function agentAccess(policy, id) {
  return Object.hasOwn(policy.agents, id) ? policy.agents[id] : { profile: 'read-only', shell: false, escape: 'deny', planningRoots: [] };
}
export function policyPaths(home = os.homedir(), env = process.env) {
  const configRoot = env.XDG_CONFIG_HOME || path.join(home, '.config');
  const dataRoot = env.XDG_DATA_HOME || path.join(home, '.local/share');
  return { home, configDir: env.OPENCODE_CONFIG_DIR || path.join(configRoot, 'opencode'),
    kitConfig: path.join(configRoot, 'opencode-kit'), policy: path.join(configRoot, 'opencode-kit/policy.json'),
    store: path.join(dataRoot, 'opencode-kit'), state: path.join(dataRoot, 'opencode-kit/state.json'),
    dataDir: path.join(dataRoot, 'opencode'), stateDir: path.join(env.XDG_STATE_HOME || path.join(home, '.local/state'), 'opencode'),
    cacheDir: path.join(env.XDG_CACHE_HOME || path.join(home, '.cache'), 'opencode') };
}
// One path inventory for native file guards, shell mounts, and installation rules.
// Do not inspect these files to discover whether they contain private data.
export function privatePaths(home = os.homedir(), env = process.env) {
  const p = policyPaths(home, env);
  const configRoot = env.XDG_CONFIG_HOME || path.join(home, '.config');
  const inConfig = ['gh', 'gcloud', 'git/credentials', 'rclone', 'Claude', 'ai.opencode.desktop',
    'mozilla', 'google-chrome', 'chromium', 'BraveSoftware', 'vivaldi', 'microsoft-edge'];
  return [...new Set([
    ...['.ssh', '.aws', '.gnupg', '.docker', '.kube', '.azure',
      '.git-credentials', '.netrc', '.npmrc', '.pypirc', '.pgpass', '.cargo/credentials.toml', '.codex', '.claude', '.claude.json', '.gemini',
      '.cache/huggingface/token', '.cache/huggingface/stored_tokens', '.password-store', '.local/share/keyrings', '.local/share/kwalletd',
      '.mozilla', '.zen', '.librewolf', '.thunderbird',
      '.bash_history', '.zsh_history', '.python_history', '.node_repl_history', '.local/share/fish/fish_history',
      '.config/opencode', '.local/share/opencode', '.local/state/opencode'].map(n => path.join(home, n)),
    ...inConfig.flatMap(n => [path.join(home, '.config', n), path.join(configRoot, n)]),
    p.configDir, p.dataDir, p.stateDir, p.kitConfig, p.state,
  ])];
}
export function loadPolicy(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid() || (st.mode & 0o022)) throw new Error('policy must be an owned, non-writable-by-others regular file');
    return validatePolicy(JSON.parse(fs.readFileSync(fd, 'utf8')));
  } catch (error) { throw new Error('Kit policy missing or invalid; run setup: ' + error.message); }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}
export function scratchPath(workspace, root) {
  return path.join(root, createHash('sha256').update(workspace).digest('hex').slice(0, 16));
}
export function canonicalTarget(file) {
  let pending = path.resolve(file).split(path.sep).filter(Boolean), current = '/', links = 0;
  while (pending.length) {
    const part = pending.shift();
    if (part === '.') continue;
    if (part === '..') { current = path.dirname(current); continue; }
    const next = path.join(current, part);
    let st;
    try { st = fs.lstatSync(next); }
    catch (error) { if (error.code !== 'ENOENT') throw error; current = next; continue; }
    if (st.isSymbolicLink()) {
      if (++links > 40) throw new Error('Too many symlinks resolving file target');
      const target = fs.readlinkSync(next);
      if (path.isAbsolute(target)) current = '/';
      pending = [...target.split(path.sep).filter(Boolean), ...pending];
    } else current = next;
  }
  return current;
}
export function canEdit(access, target, { workspace, scratch }) {
  if (inside(target, scratch)) return true;
  if (!inside(target, workspace)) return false;
  if (path.relative(workspace, target).split(path.sep).some(p => reserved.has(p))) return false;
  if (access.profile === 'workspace-write') return true;
  return access.profile === 'planner' && access.planningRoots.some(root => inside(target, path.join(workspace, root)));
}
export function isProjectConfigEdit(target, workspace) {
  if (!inside(target, workspace)) return false;
  const parts = path.relative(workspace, target).split(path.sep);
  return !parts.some(p => GIT_RESERVED.has(p)) && parts.some(p => CONFIG_RESERVED.has(p));
}
function readSafeSmallText(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid() || st.size > 4096) return null;
    return fs.readFileSync(fd, 'utf8').trim();
  } catch { return null; }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ } }
}
export function opencodeDataDirs(home = os.homedir(), env = process.env) {
  return [...new Set([path.join(home, '.local/share/opencode'), policyPaths(home, env).dataDir].filter(Boolean).map(canonicalTarget))];
}
export function findOpencodeWorktree(dir, home = os.homedir(), env = process.env) {
  let real;
  try { real = canonicalTarget(dir); }
  catch { return null; }
  const dataDir = opencodeDataDirs(home, env).find(d => {
    const wtBase = path.join(d, 'worktree');
    return inside(real, wtBase) && real !== wtBase;
  });
  if (!dataDir) return null;
  const wtBase = path.join(dataDir, 'worktree');
  const priv = privatePaths(home, env).map(canonicalTarget);
  let current = real;
  while (current !== wtBase) {
    const dotGit = path.join(current, '.git');
    let st;
    try { st = fs.lstatSync(dotGit); }
    catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        const parent = path.dirname(current);
        if (parent === current) break;
        current = parent;
        continue;
      }
      return null;
    }
    if (st.isSymbolicLink() || !st.isFile() || st.uid !== process.getuid() || st.size > 4096) return null;
    const rawGit = readSafeSmallText(dotGit);
    const match = rawGit && /^gitdir:\s*(.+)$/.exec(rawGit);
    if (!match) return null;
    let gitdir, commonDir;
    try {
      gitdir = fs.realpathSync(path.resolve(current, match[1].trim()));
      if (!fs.statSync(gitdir).isDirectory() || path.basename(path.dirname(gitdir)) !== 'worktrees') return null;
      const backText = readSafeSmallText(path.join(gitdir, 'gitdir'));
      if (!backText || canonicalTarget(path.resolve(gitdir, backText)) !== canonicalTarget(dotGit)) return null;
      const commonText = readSafeSmallText(path.join(gitdir, 'commondir'));
      if (!commonText) return null;
      commonDir = fs.realpathSync(path.resolve(gitdir, commonText));
      if (!fs.statSync(commonDir).isDirectory()) return null;
    } catch { return null; }
    const repoRoot = path.dirname(commonDir);
    if (priv.some(p => inside(gitdir, p) || inside(commonDir, p) || inside(repoRoot, p))) return null;
    return { root: current, dataDir, repoRoot, gitdir, commonDir };
  }
  return null;
}
