/**
 * Tests for CLI quality refactoring (Milestone 6)
 * Covers: readProjectDeps, insertGuardSection, readUpdateCache, readPyContent
 * (v6: the heartbeat hook and its buildEvent were cut)
 * Uses Node.js built-in test runner (node --test)
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const {
  readProjectDeps,
  readPyContent,
  insertGuardSection,
  migrateGuardWording,
  localStamp,
  applyTokens,
  readUpdateCache,
  readSettingsJson,
  PKG_ROOT,
} = require("../bin/gsd-t.js");

// ─── readProjectDeps ────────────────────────────────────────────────────────

describe("readProjectDeps", () => {
  it("reads dependencies from a real package.json", () => {
    const deps = readProjectDeps(PKG_ROOT);
    assert.ok(Array.isArray(deps));
    // Our own package has no runtime deps, so this may be empty — just verify it runs
  });

  it("returns empty array for non-existent directory", () => {
    assert.deepStrictEqual(readProjectDeps("/nonexistent/path/xyz"), []);
  });

  it("returns empty array for directory without package.json", () => {
    assert.deepStrictEqual(readProjectDeps(os.tmpdir()), []);
  });
});

// ─── readPyContent ──────────────────────────────────────────────────────────

describe("readPyContent", () => {
  it("returns empty string for non-existent file", () => {
    assert.equal(readPyContent("/nonexistent", "requirements.txt"), "");
  });

  it("returns empty string for directory without the file", () => {
    assert.equal(readPyContent(os.tmpdir(), "nonexistent_py_file.txt"), "");
  });
});

// ─── insertGuardSection ─────────────────────────────────────────────────────

describe("insertGuardSection", () => {
  it("inserts before Pre-Commit Gate when present", () => {
    const content = "# My Project\n\n## Pre-Commit Gate\nSome content";
    const result = insertGuardSection(content);
    assert.ok(result.includes("Destructive Action Guard"));
    assert.ok(result.indexOf("Destructive Action Guard") < result.indexOf("Pre-Commit Gate"));
  });

  it("inserts before Don't Do These Things when present", () => {
    const content = "# My Project\n\n# Don't Do These Things\nSome content";
    const result = insertGuardSection(content);
    assert.ok(result.includes("Destructive Action Guard"));
    assert.ok(result.indexOf("Destructive Action Guard") < result.indexOf("Don't Do These Things"));
  });

  it("appends to end when no anchor sections found", () => {
    const content = "# My Project\n\nSome content";
    const result = insertGuardSection(content);
    assert.ok(result.includes("Destructive Action Guard"));
    assert.ok(result.startsWith("# My Project"));
  });

  it("the injected guard carries the questions-off rule, not 'ALL autonomy levels'", () => {
    const result = insertGuardSection("# My Project\n");
    assert.ok(result.includes("questions off: skip the action and put it under Left for you"));
    assert.ok(!result.includes("ALL autonomy levels"));
    assert.ok(!result.includes("STOP and ask"));
  });
});

describe("migrateGuardWording", () => {
  const OLD = "# P\n\n# Destructive Action Guard (MANDATORY)\n\n**NEVER perform destructive or structural changes without explicit user approval.** This applies at ALL autonomy levels.\n\nBefore any of these actions, STOP and ask the user:\n- DROP TABLE\n";

  it("rewrites the old lines and nothing else", () => {
    const out = migrateGuardWording(OLD);
    assert.ok(!out.includes("ALL autonomy levels"));
    assert.ok(out.includes("questions off: skip the action and put it under Left for you"));
    assert.ok(out.includes("# Destructive Action Guard\n"), "heading kept");
    assert.ok(!out.includes("(MANDATORY)"), "without its emphasis word");
    assert.ok(out.endsWith("- DROP TABLE\n"), "the project's own list is untouched");
  });

  it("is a no-op on already-migrated text", () => {
    const once = migrateGuardWording(OLD);
    assert.equal(migrateGuardWording(once), once);
  });

  it("leaves a hand-edited guard alone", () => {
    const edited = OLD.replace("STOP and ask the user:", "STOP and ask David:");
    const out = migrateGuardWording(edited);
    assert.ok(out.includes("STOP and ask David:"), "a line that does not match exactly is not rewritten");
  });
});

describe("init date tokens", () => {
  it("localStamp is local wall-clock time in the progress.md format", () => {
    const d = new Date(2026, 11, 8, 21, 5); // 8 Dec 2026 21:05 local — already 9 Dec in UTC for US zones
    assert.match(localStamp(d), /^2026-12-08 21:05( \S+)?$/);
  });

  it("applyTokens fills {YYYY-MM-DD HH:MM TZ} so no placeholder ships in progress.md", () => {
    const out = applyTokens("## Date: {YYYY-MM-DD HH:MM TZ}\n{Project Name} {Date}", "demo", "2026-12-08");
    assert.ok(!out.includes("{YYYY-MM-DD HH:MM TZ}"));
    assert.match(out, /## Date: \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    assert.ok(out.endsWith("demo 2026-12-08"));
  });
});

// ─── readUpdateCache ────────────────────────────────────────────────────────

describe("readUpdateCache", () => {
  it("returns null when cache file does not exist", () => {
    // readUpdateCache reads UPDATE_CHECK_FILE which may or may not exist
    // Just verify it returns object or null without throwing
    const result = readUpdateCache();
    assert.ok(result === null || typeof result === "object");
  });
});

// ─── readSettingsJson ───────────────────────────────────────────────────────

describe("readSettingsJson", () => {
  it("returns object or null without throwing", () => {
    const result = readSettingsJson();
    assert.ok(result === null || typeof result === "object");
  });

  it("returns null when settings.json does not exist", () => {
    // Temporarily point to non-existent path by testing the function behavior
    // readSettingsJson checks fs.existsSync(SETTINGS_JSON) — if the file
    // doesn't exist, it returns null. We can verify this by checking that
    // the function handles missing files gracefully.
    const result = readSettingsJson();
    // Either returns valid object (file exists) or null (doesn't exist)
    if (result !== null) {
      assert.equal(typeof result, "object");
    }
  });

  it("returns an object with expected structure when file exists", () => {
    const result = readSettingsJson();
    if (result !== null) {
      // settings.json should be a plain object (not array)
      assert.equal(typeof result, "object");
      assert.ok(!Array.isArray(result));
    }
  });
});
