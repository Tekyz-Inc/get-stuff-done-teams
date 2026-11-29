'use strict';

/**
 * Three graph hooks retired on 2026-11-28 after a 60-day audit showed no effect:
 *
 *   gsd-t-graph-intercept  (PostToolUse Grep) — 0 replacements; the PreToolUse
 *                          graph search guard blocks those searches first.
 *   gsd-t-read-intercept   (PostToolUse Read) — Claude Code rejected its
 *                          updatedToolOutput every time.
 *   gsd-t-graph-use-report (Stop) — its message did not change graph use.
 *
 * Dropping the registration is not enough: a machine that installed them keeps
 * running them out of its own settings.json. The installer must REMOVE the
 * entries, leave every unrelated hook alone, and never register them again.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const REPO = path.join(__dirname, '..');
const INSTALLER = path.join(REPO, 'bin', 'gsd-t.js');
const gsdt = require(INSTALLER);

const RETIRED = ['gsd-t-graph-intercept', 'gsd-t-read-intercept', 'gsd-t-graph-use-report'];

// The exact command earlier installs wrote into settings.json for each hook.
function liveCommand(marker) {
  return `bash -c '[ -f "$(npm root -g)/@tekyzinc/gsd-t/scripts/${marker}.js" ] && node "$(npm root -g)/@tekyzinc/gsd-t/scripts/${marker}.js" || true'`;
}

// settings.json as a machine that installed all three carries it, plus hooks
// that are not being retired: a live GSD-T guard and two of the user's own.
function settingsWithRetiredHooks() {
  return {
    hooks: {
      PostToolUse: [
        { matcher: 'Grep', hooks: [{ type: 'command', command: liveCommand('gsd-t-graph-intercept') }] },
        { matcher: 'Read', hooks: [
          { type: 'command', command: liveCommand('gsd-t-read-intercept') },
          { type: 'command', command: 'echo user-read-hook' },
        ] },
      ],
      Stop: [{ matcher: '', hooks: [
        { type: 'command', command: liveCommand('gsd-t-graph-use-report') },
        { type: 'command', command: 'echo user-stop-hook' },
      ] }],
      PreToolUse: [{ matcher: 'Bash|Grep', hooks: [
        { type: 'command', command: 'node "$(npm root -g)/@tekyzinc/gsd-t/scripts/gsd-t-graph-search-guard.js"' },
      ] }],
    },
  };
}

function rm(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} }
function write(file, body) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); }
function read(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function commands(settings) {
  return Object.values(settings.hooks).flat().flatMap((g) => g.hooks.map((h) => h.command));
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('the three scripts are gone from the package', () => {
  for (const marker of RETIRED) {
    assert.equal(fs.existsSync(path.join(REPO, 'scripts', `${marker}.js`)), false,
      `scripts/${marker}.js was retired and must not ship`);
  }
});

test('the three markers moved from the registered list to the retired list', () => {
  for (const marker of RETIRED) {
    assert.ok(!gsdt.GSDT_HOOK_MARKERS.includes(marker), `${marker} must not be a hook GSD-T registers`);
    assert.ok(gsdt.RETIRED_V6.hookMarkers.includes(marker), `${marker} must be removed from settings.json on install`);
    assert.ok(Array.isArray(gsdt.RETIRED_V6.scripts[`${marker}.js`]), `${marker}.js needs its shipped header recorded`);
  }
});

test('the retirement path removes all three hooks and keeps every unrelated one', () => {
  const dir = fs.mkdtempSync(path.join(path.dirname(REPO), '.gsdt-graph-hooks-'));
  const file = path.join(dir, 'settings.json');
  try {
    fs.writeFileSync(file, JSON.stringify(settingsWithRetiredHooks(), null, 2));
    assert.equal(gsdt.removeRetiredHooks(file).removed, 3);

    const after = read(file);
    const cmds = commands(after);
    for (const marker of RETIRED) {
      assert.ok(!cmds.some((c) => c.includes(marker)), `${marker} must be gone`);
    }
    assert.deepEqual(cmds.sort(), [
      'echo user-read-hook',
      'echo user-stop-hook',
      'node "$(npm root -g)/@tekyzinc/gsd-t/scripts/gsd-t-graph-search-guard.js"',
    ].sort(), 'unrelated hooks survive, nothing else is added');
    // The Grep group held only the retired hook, so the empty group goes; the
    // Read group keeps the user's hook and its matcher.
    assert.equal(after.hooks.PostToolUse.length, 1);
    assert.equal(after.hooks.PostToolUse[0].matcher, 'Read');

    assert.equal(gsdt.removeRetiredHooks(file).removed, 0, 'a second run finds nothing to do');
  } finally { rm(dir); }
});

test('install removes the three hooks from a machine that has them, and moves stray script copies', () => {
  const home = fs.mkdtempSync(path.join(path.dirname(REPO), '.gsdt-graph-hooks-home-'));
  const C = path.join(home, '.claude');
  try {
    write(path.join(C, 'settings.json'), JSON.stringify(settingsWithRetiredHooks(), null, 2));
    for (const marker of RETIRED) {
      write(path.join(C, 'scripts', `${marker}.js`),
        `/**\n * ${gsdt.RETIRED_V6.scripts[`${marker}.js`][0]}\n */\n`);
    }

    execFileSync('node', [INSTALLER, 'install'], {
      env: { ...process.env, HOME: home }, encoding: 'utf8', stdio: 'pipe',
    });

    const settings = read(path.join(C, 'settings.json'));
    const cmds = commands(settings);
    for (const marker of RETIRED) {
      assert.ok(!cmds.some((c) => c.includes(marker)), `${marker} must be removed by install`);
      assert.equal(fs.existsSync(path.join(C, 'scripts', `${marker}.js`)), false, `${marker}.js must be moved`);
      assert.ok(fs.existsSync(path.join(C, '.gsd-t-retired', today(), 'scripts', `${marker}.js`)),
        `${marker}.js is kept in the dated backup`);
    }
    assert.ok(cmds.includes('echo user-read-hook'), 'the user hook beside read-intercept survives');
    assert.ok(cmds.includes('echo user-stop-hook'), 'the user hook beside the use report survives');
    assert.equal(cmds.filter((c) => c.includes('gsd-t-graph-search-guard')).length, 1,
      'the graph search guard stays registered, once');
  } finally { rm(home); }
});

test('a fresh install registers none of the three', () => {
  const home = fs.mkdtempSync(path.join(path.dirname(REPO), '.gsdt-graph-hooks-fresh-'));
  const C = path.join(home, '.claude');
  try {
    fs.mkdirSync(C, { recursive: true });
    execFileSync('node', [INSTALLER, 'install'], {
      env: { ...process.env, HOME: home }, encoding: 'utf8', stdio: 'pipe',
    });
    const cmds = commands(read(path.join(C, 'settings.json')));
    assert.ok(cmds.length > 0, 'install registered its hooks');
    for (const marker of RETIRED) {
      assert.ok(!cmds.some((c) => c.includes(marker)), `${marker} must not be registered by a fresh install`);
    }
    assert.ok(cmds.some((c) => c.includes('gsd-t-graph-search-guard')), 'the graph search guard is still registered');
  } finally { rm(home); }
});
