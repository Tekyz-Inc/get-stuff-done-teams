// Unpatched: N real processes record at once, as the test does; tally what goes wrong.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const tool = process.argv[2], N = Number(process.argv[3]), ROUNDS = Number(process.argv[4]);
const lc = require(tool);
const script = `require(${JSON.stringify(tool)}).recordWorktree(process.argv[1], { branch: 'b' + process.argv[2], worktreePath: '/x/' + process.argv[2] })`;
(async () => {
  const tally = { rounds: ROUNDS, writers: N, failedWriters: 0, roundsWithFailure: 0, roundsWithLostEntry: 0, errors: {} };
  for (let r = 0; r < ROUNDS; r++) {
    const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'regstress-')));
    for (const a of [['init', '-q', '-b', 'main'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i']]) spawnSync('git', a, { cwd: d });
    const res = await Promise.all(Array.from({ length: N }, (_, i) => new Promise((resolve) => {
      const p = spawn(process.execPath, ['-e', script, d, String(i)], { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = ''; p.stderr.on('data', (c) => (err += c));
      p.on('exit', (code) => resolve({ code, err }));
    })));
    const bad = res.filter((x) => x.code !== 0), ok = res.length - bad.length;
    for (const b of bad) { const m = (b.err.match(/Error: [^\n]*/) || ['unknown'])[0].replace(d, '<repo>').slice(0, 110); tally.errors[m] = (tally.errors[m] || 0) + 1; }
    tally.failedWriters += bad.length; if (bad.length) tally.roundsWithFailure++;
    if (Object.keys(lc.readRegistry(d).worktrees).length < ok) tally.roundsWithLostEntry++;
    fs.rmSync(d, { recursive: true });
  }
  console.log(JSON.stringify(tally, null, 2));
})();
