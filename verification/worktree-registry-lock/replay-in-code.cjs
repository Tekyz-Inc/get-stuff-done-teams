// Replays, against the REAL code, the two paths the model checker found while
// the code still had clearIfOrphaned, by doing between two of the code's file
// calls exactly what the other processes did in each trace.
// Exit 0 = neither path fails; exit 1 = one was reproduced (as both are at ba6edc16).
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
const real = { openSync: fs.openSync, existsSync: fs.existsSync, readFileSync: fs.readFileSync };
// Runs `others` once, at the first moment a waiting writer has looked at the lock:
// after it saw the lock exists / read its pid (the removed clearIfOrphaned), or,
// when it does neither, after its second failed try. `busy(n)` runs after every
// failed try (EEXIST) from then on.
function interleave(lock, at, others, busy) {
  let fired = false, tries = 0;
  const fire = () => { if (!fired) { fired = true; others(); return true; } return false; };
  fs.existsSync = (p) => { const r = real.existsSync(p); if (p === lock && r && at === 'exists') fire(); return r; };
  fs.readFileSync = (p, ...a) => { const r = real.readFileSync(p, ...a); if (p === lock && at === 'read') fire(); return r; };
  fs.openSync = (p, ...a) => {
    try { return real.openSync(p, ...a); } catch (e) {
      if (p === lock && e.code === 'EEXIST' && ++tries >= 2 && !fire() && busy) busy();
      throw e;
    }
  };
}
let reproduced = false;

// Trace 1 (rule 2): w1 holds the lock; w2 sees it is busy; w1 unlocks; w2 goes on.
{
  const d = repo(), lock = path.join(d, lc.REGISTRY_REL) + '.lock';
  fs.writeFileSync(lock, String(process.ppid));            // w1 holds the lock, alive
  interleave(lock, 'exists', () => fs.unlinkSync(lock));   // w1 unlocks
  let err = null;
  try { lc.recordWorktree(d, { branch: 'w2', worktreePath: '/x/w2' }); } catch (e) { err = e; }
  Object.assign(fs, real);
  const landed = Object.keys(lc.readRegistry(d).worktrees).includes('w2');
  if (err || !landed) reproduced = true;
  console.log('TRACE 1 busy-lock failure:', err ? `REPRODUCED — ${err.code}: ${err.message.split(',')[0]}` : landed ? 'not reproduced — w2 waited, then recorded' : 'REPRODUCED — w2 returned without recording');
}
// Trace 2 (rule 1): the lock holds w1's pid; w1 unlocks and exits; w3 takes the lock and
// reads the registry. The removed code then found w1 dead, deleted the lock (now w3's)
// and wrote; w3 wrote its older copy and w2's entry was gone. w2 must leave w3's lock alone.
{
  const d = repo(), lock = path.join(d, lc.REGISTRY_REL) + '.lock', reg = path.join(d, lc.REGISTRY_REL);
  const w1 = spawnSync(process.execPath, ['-e', '']).pid;   // w1: a process that has exited
  const w3 = String(process.ppid);                          // w3: alive
  fs.writeFileSync(lock, String(w1));
  let w3snap = null, w3wrote = false;
  const w3writes = () => { w3wrote = true; w3snap.worktrees.w3 = { path: '/x/w3' }; fs.writeFileSync(reg, JSON.stringify(w3snap, null, 2)); };
  interleave(lock, 'read', () => {
    fs.unlinkSync(lock);                                    // w1 unlocks (and has exited)
    fs.writeFileSync(lock, w3);                             // w3 takes the lock
    w3snap = lc.readRegistry(d);                            // w3 reads the registry
  }, () => {                                                // w2 found w3's lock busy and left it:
    if (!w3wrote) { w3writes(); fs.unlinkSync(lock); }      // w3 writes and unlocks
  });
  lc.recordWorktree(d, { branch: 'w2', worktreePath: '/x/w2' });
  Object.assign(fs, real);
  const stolen = !w3wrote;                                  // w2 got the lock while w3 still held it
  const afterW2 = Object.keys(lc.readRegistry(d).worktrees).sort();
  if (stolen) w3writes();                                   // w3 finishes its own update
  const end = Object.keys(lc.readRegistry(d).worktrees).sort();
  const lost = stolen || !end.includes('w2') || !end.includes('w3');
  if (lost) reproduced = true;
  console.log('TRACE 2 lost entry: after w2 wrote:', afterW2, '→ at the end:', end, lost ? "REPRODUCED — w2 removed w3's lock, recorded, exited 0, entry gone" : "not reproduced — w2 left w3's lock alone; both entries recorded");
}
process.exitCode = reproduced ? 1 : 0;
