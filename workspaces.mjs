import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { inside, validateAccess } from './policy.mjs';

function pidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code !== 'ESRCH'; }
}

// Authority is persisted outside project files and model-mutable session metadata.
// Only session IDs, canonical approved directories, and optional access ceilings are stored, never messages.
export function workspaceStore(directory) {
  function prepare() {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    let current = directory;
    while (current !== path.dirname(current)) {
      const stat = fs.lstatSync(current);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe workspace approval directory');
      current = path.dirname(current);
    }
    const stat = fs.statSync(directory);
    if (stat.uid !== process.getuid() || (stat.mode & 0o077)) throw new Error('Workspace approvals must be private and owned by this user');
  }
  function file(sessionID) {
    if (typeof sessionID !== 'string' || !/^[\w-]{1,200}$/.test(sessionID)) throw new Error('Invalid workspace approval session ID');
    return path.join(directory, sessionID + '.json');
  }
  function readRecord(sessionID) {
    prepare();
    const target = file(sessionID); let fd;
    try {
      fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.size > 1024 * 1024) throw new Error('Unsafe workspace approval file');
      const record = JSON.parse(fs.readFileSync(fd, 'utf8'));
      if (record.schemaVersion !== 1 || record.sessionID !== sessionID || !Array.isArray(record.roots) || !record.roots.length
        || record.roots.some(root => typeof root !== 'string' || !path.isAbsolute(root) || path.normalize(root) !== root || /[\0\r\n]/.test(root))) throw new Error('Invalid workspace approval record');
      const ceiling = record.ceiling === undefined || record.ceiling === null ? null : validateAccess(record.ceiling);
      return { roots: record.roots, ceiling };
    } catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  }
  function read(sessionID) {
    return readRecord(sessionID)?.roots;
  }
  function seed(sessionID, roots, ceiling = null) {
    prepare(); const target = file(sessionID); let fd;
    const validCeiling = ceiling ? validateAccess(ceiling) : null;
    try {
      fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
      fs.writeFileSync(fd, JSON.stringify({ schemaVersion: 1, sessionID, roots, ...(validCeiling ? { ceiling: validCeiling } : {}) }) + '\n');
      fs.fsyncSync(fd);
    } catch (error) { if (error.code !== 'EEXIST') throw error; }
    finally { if (fd !== undefined) fs.closeSync(fd); }
    return read(sessionID);
  }
  async function withLock(lock, fn) {
    const deadline = Date.now() + 5000;
    while (true) {
      let fd;
      try {
        fd = fs.openSync(lock, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
        try { fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, createdAt: Date.now() }) + '\n'); }
        finally { fs.closeSync(fd); }
        break;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        let recovered = false;
        try {
          const stat = fs.lstatSync(lock);
          if (stat.isFile() && stat.uid === process.getuid() && !(stat.mode & 0o077)) {
            let parsed = null;
            let readFD;
            try {
              readFD = fs.openSync(lock, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
              parsed = JSON.parse(fs.readFileSync(readFD, 'utf8'));
            } catch (e) {
              if (e.code === 'ENOENT') recovered = true;
            } finally { if (readFD !== undefined) fs.closeSync(readFD); }
            if (!recovered && parsed && !pidAlive(parsed.pid)) { fs.unlinkSync(lock); recovered = true; }
            else if (!recovered && parsed === null && Date.now() - stat.mtimeMs > 250) { fs.unlinkSync(lock); recovered = true; }
          }
        } catch { /* Another process may have already released it. */ }
        if (recovered) continue;
        if (Date.now() >= deadline) throw new Error('Workspace approval lock busy: ' + lock);
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    }
    try { return await fn(); }
    finally { try { fs.unlinkSync(lock); } catch { /* ignore */ } }
  }
  async function approve(sessionID, root) {
    prepare(); const target = file(sessionID), lock = target + '.lock';
    await withLock(lock, () => {
      const temporary = target + '.' + randomUUID();
      try {
        const record = readRecord(sessionID);
        if (!record) throw new Error('Session workspace must be initialized before approval');
        const roots = [...record.roots];
        if (!roots.includes(root)) roots.push(root);
        fs.writeFileSync(temporary, JSON.stringify({ schemaVersion: 1, sessionID, roots, ...(record.ceiling ? { ceiling: record.ceiling } : {}) }) + '\n', { flag: 'wx', mode: 0o600 });
        fs.renameSync(temporary, target);
      } finally { fs.rmSync(temporary, { force: true }); }
    });
  }
  function remove(sessionID) {
    const target = file(sessionID);
    fs.rmSync(target, { force: true });
    fs.rmSync(target + '.lock', { force: true });
  }
  function select(roots, target) {
    return roots.filter(root => inside(target, root)).sort((a, b) => b.length - a.length)[0];
  }
  return { read, readRecord, seed, approve, remove, select };
}
