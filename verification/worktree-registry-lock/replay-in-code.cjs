// Replays the model checker's two traces against the REAL code by doing, between
// two of its file calls, exactly what the other processes do in the trace.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const lc = require(process.argv[2]);
function repo() {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reglock-')));
  for (const a of [['init', '-q', '-b', 'main'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i']])
    spawnSync('git', a, { cwd: d });
  fs.mkdirSync(path.join(d, '.gsd-t'));
  return d;
}
const realExists = fs.existsSync, realRead = fs.readFileSync;

// Trace 1 (rule 2): w1 holds the lock; w2 sees it exists; w1 unlocks; w2 reads it.
{
  const d = repo(), lock = path.join(d, lc.REGISTRY_REL) + '.lock';
  fs.writeFileSync(lock, String(process.ppid));            // w1 holds the lock, alive
  fs.existsSync = (p) => { const r = realExists(p); if (p === lock && r) fs.unlinkSync(lock); return r; }; // w1 unlocks
  let err = null;
  try { lc.recordWorktree(d, { branch: 'w2', worktreePath: '/x/w2' }); } catch (e) { err = e; }
  fs.existsSync = realExists;
  console.log('TRACE 1 busy-lock failure:', err ? `REPRODUCED — ${err.code}: ${err.message.split(',')[0]}` : 'not reproduced');
}
// Trace 2 (rule 1): w2 reads w1's pid; w1 unlocks and exits; w3 takes the lock and
// reads the registry; w2 finds w1 dead and removes the lock (now w3's); w2 writes; w3 writes.
{
  const d = repo(), lock = path.join(d, lc.REGISTRY_REL) + '.lock';
  const w1 = spawnSync(process.execPath, ['-e', '']).pid;   // w1: a process that has exited
  fs.writeFileSync(lock, String(w1));
  let w3snap = null, swapped = false;
  fs.readFileSync = (p, ...a) => {
    const r = realRead(p, ...a);
    if (p === lock && !swapped) {                           // after w2 read w1's pid:
      swapped = true;
      fs.unlinkSync(lock);                                  //   w1 unlocks (and has exited)
      fs.writeFileSync(lock, String(process.ppid));         //   w3 takes the lock, alive
      w3snap = lc.readRegistry(d);                          //   w3 reads the registry
    }
    return r;
  };
  lc.recordWorktree(d, { branch: 'w2', worktreePath: '/x/w2' });   // w2 clears "orphan", locks, writes
  fs.readFileSync = realRead;
  const afterW2 = Object.keys(lc.readRegistry(d).worktrees);
  w3snap.worktrees.w3 = { path: '/x/w3' };                  // w3 finishes its own update
  fs.writeFileSync(path.join(d, lc.REGISTRY_REL), JSON.stringify(w3snap, null, 2));
  const end = Object.keys(lc.readRegistry(d).worktrees);
  console.log('TRACE 2 lost entry: after w2 wrote:', afterW2, '→ after w3 wrote:', end, end.includes('w2') ? 'not reproduced' : 'REPRODUCED — w2 recorded, exited 0, entry gone');
}
