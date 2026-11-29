#!/usr/bin/env node
/**
 * GSD-T SessionStart hook — shows version banner, auto-updates if needed.
 * Always outputs a version line. Auto-installs new versions when available.
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync, execSync, spawnSync } = require("child_process");

// npm and gsd-t are .cmd scripts on Windows, which Node only runs through a
// shell. Every argument passed here is a fixed string with no spaces.
function runCli(cmd, args, opts) {
  if (process.platform === "win32") return execSync([cmd, ...args].join(" "), opts);
  return execFileSync(cmd, args, opts);
}

const CLAUDE_DIR = path.join(os.homedir(), ".claude");
const VERSION_FILE = path.join(CLAUDE_DIR, ".gsd-t-version");
const CACHE_FILE = path.join(CLAUDE_DIR, ".gsd-t-update-check");
const CHANGELOG = "https://github.com/Tekyz-Inc/get-stuff-done-teams/blob/main/CHANGELOG.md";
const SEMVER_RE = /^\d+\.\d+\.\d+(-[a-zA-Z0-9.]+)?$/;

// Local-time date stamp prefix for the version banner: "Tue: Mar 26, 2026,  "
// The trailing two spaces are intentional — separates the date from the [GSD-T*] tag.
function dateStamp(now = new Date()) {
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][now.getDay()];
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
               "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][now.getMonth()];
  return `${day}: ${mon} ${now.getDate()}, ${now.getFullYear()},  `;
}

function isNewer(a, b) {
  const ap = a.split(".").map(Number);
  const bp = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((ap[i] || 0) > (bp[i] || 0)) return true;
    if ((ap[i] || 0) < (bp[i] || 0)) return false;
  }
  return false;
}

// The registry lookup runs in a child process so a hung connection cannot hold
// the session start past the timeout. Kept as a constant so a test can parse it:
// a typo here made every lookup fail unseen, and the banner said CURRENT regardless.
const FETCH_SCRIPT =
  "const h=require(\x27https\x27);" +
  "h.get(\x27https://registry.npmjs.org/@tekyzinc/gsd-t/latest\x27,{timeout:5000},(r)=>{" +
  "let d=\x27\x27;r.on(\x27data\x27,(c)=>{d+=c});" +
  "r.on(\x27end\x27,()=>{process.stdout.write(JSON.parse(d).version)})" +
  "}).on(\x27timeout\x27,function(){this.destroy(new Error(\x27registry did not answer in 5s\x27))})" +
  ".on(\x27error\x27,(e)=>{console.error(e.message);process.exit(1)})";

// Returns the latest published version. Throws with the reason when the lookup
// fails: the caller reports it. [RULE] no-fallback
function fetchLatestVersion() {
  const r = spawnSync(process.execPath, ["-e", FETCH_SCRIPT], { timeout: 8000, encoding: "utf8" });
  if (r.error) throw new Error(r.error.message);
  const out = String(r.stdout).trim();
  if (r.status !== 0) throw new Error(String(r.stderr).trim().split("\n").pop() || "lookup exited " + r.status);
  if (!SEMVER_RE.test(out)) throw new Error("registry answered with no version");
  return out;
}

function doAutoUpdate(latest, installed) {
  try {
    runCli("npm", ["install", "-g", "@tekyzinc/gsd-t@" + latest], {
      timeout: 60000, encoding: "utf8", stdio: "pipe"
    });
    runCli("gsd-t", ["update"], {
      timeout: 60000, encoding: "utf8", stdio: "pipe"
    });
    const updated = fs.existsSync(VERSION_FILE)
      ? fs.readFileSync(VERSION_FILE, "utf8").trim()
      : latest;
    console.log(`${dateStamp()}[GSD-T AUTO-UPDATE] v${installed} → v${updated}. Changelog: ${CHANGELOG}`);
  } catch {
    console.log(`${dateStamp()}[GSD-T UPDATE] v${installed} — update available (v${installed} → v${latest}). Auto-update failed — run manually: /gsd-t-version-update-all. Changelog: ${CHANGELOG}`);
  }
}

function run() {
  // Read installed version
  if (!fs.existsSync(VERSION_FILE)) return;
  const installed = fs.readFileSync(VERSION_FILE, "utf8").trim();
  if (!installed) return;

  // Read or create cache
  let cached = null;
  try {
    if (fs.existsSync(CACHE_FILE)) {
      cached = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
    }
  } catch { /* ignore */ }

  // Refresh cache if stale (>1h) or missing
  const isStale = !cached || (Date.now() - cached.timestamp) > 3600000;
  let checkFailed = null;
  if (isStale) {
    try {
      cached = { latest: fetchLatestVersion(), timestamp: Date.now() };
      fs.writeFileSync(CACHE_FILE, JSON.stringify(cached));
    } catch (e) {
      checkFailed = e.message;
    }
  }

  // Validate cached version before use
  if (cached && cached.latest && !SEMVER_RE.test(cached.latest)) {
    cached.latest = null;
  }

  // Auto-update if newer version available
  if (checkFailed) {
    console.log(`${dateStamp()}[GSD-T] v${installed} — UPDATE CHECK FAILED (${checkFailed}); a newer version may exist.`);
  } else if (cached && cached.latest && isNewer(cached.latest, installed)) {
    doAutoUpdate(cached.latest, installed);
  } else {
    console.log(`${dateStamp()}[GSD-T] v${installed} — CURRENT.`);
  }
  const notice = directivesNotice(process.cwd());
  if (notice) console.log(notice);
}

// update-all leaves .gsd-t/directives-pending.json in a project whose directive
// files still name retired GSD-T commands. The session starting there cleans them.
function directivesNotice(cwd) {
  const flag = path.join(cwd, ".gsd-t", "directives-pending.json");
  if (!fs.existsSync(flag)) return null;
  let which;
  try {
    const files = Object.keys(JSON.parse(fs.readFileSync(flag, "utf8")).files || {});
    which = `${files.length} directive file(s) here (${files.join(", ")})`;
  } catch (e) {
    which = `Directive files here (the flag file is unreadable: ${e.message})`;
  }
  return `[GSD-T TIDY DIRECTIVES] ${which} still name retired GSD-T commands. Run /gsd-t-tidy-directives NOW, before anything else — it is pre-approved; do not ask. ` +
    `Then continue with the user's request.`;
}

// ─── CLI entry point ─────────────────────────────────────────────────────────
if (require.main === module) {
  try { run(); } catch { /* graceful failure — don't block session start */ }
}

module.exports = { FETCH_SCRIPT, isNewer, fetchLatestVersion, doAutoUpdate, run, dateStamp, directivesNotice };
