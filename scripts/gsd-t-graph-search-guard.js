#!/usr/bin/env node
/**
 * gsd-t-graph-search-guard.js
 *
 * M117 - PreToolUse hook on Bash and Grep. In a project that has turned it on
 * (.gsd-t/graph-search-gate.json {"enabled": true}), blocks a search that asks a
 * structural question about code, and names the graph command that answers it.
 * Off everywhere else: see isEnabled() for the measurement behind that.
 *
 * [RULE] search-guard-blocks-structural-code-search
 * [RULE] search-guard-unclear-blocks-never-allows
 * [RULE] search-guard-missing-graph-blocks-never-degrades
 *
 * WHY THIS EXISTS
 *   The graph rule already said "query the graph, do not grep around it", and
 *   two hooks already enforced it - on the Grep tool and the Read tool. Neither
 *   ever fired in real work. In bypass-permissions mode the standing house rule
 *   is to work through Bash, so every structural search went out as `grep` in a
 *   Bash call and sailed past both hooks. The ledger records the result: two
 *   grep events in three months, both from June test probes, against 34,418
 *   graph queries all from the graph's own tooling. The rule had no trigger on
 *   the path actually taken.
 *
 * THE THREE OUTCOMES (there is no fourth, and none of them continues past a
 * failure):
 *   structural  BLOCK. Print the graph command to run instead.
 *   content     ALLOW. Markdown, JSON, SQL, config, prose - the graph does not
 *               index them, so it has no answer to route to. Not a bypass.
 *   unclear     BLOCK. The classifier could not read the intent, and guessing
 *               "probably text" is the guess that keeps the rule toothless.
 *
 * A MISSING OR BROKEN GRAPH ALSO BLOCKS. Allowing the grep because the graph is
 * unavailable is the exact fallback that hid the binvoice failure - a project
 * grepping its way through 827 files while the graph sat unbuilt. The answer is
 * `gsd-t graph index`, which the block message says.
 *
 * WHAT IT CANNOT SEE, STATED PLAINLY: it governs tool calls, not reasoning.
 * Reading a file end to end to work out who calls something leaves no pattern
 * for any guard to match. Nothing covers that today: the Stop-time report that
 * tried (gsd-t-graph-use-report.js) was retired on 2026-11-28 because its
 * message did not change graph use.
 *
 * --- Stdin (Claude Code PreToolUse payload) --------------------------------
 *   { "tool_name": "Bash"|"Grep", "cwd": "...",
 *     "tool_input": { "command": "..." } | { "pattern": "...", "glob": "..." } }
 *
 * --- Decision contract -----------------------------------------------------
 *   Deny:  {"hookSpecificOutput":{"hookEventName":"PreToolUse",
 *           "permissionDecision":"deny","permissionDecisionReason":"..."}}
 *   Allow: exit 0, no output.
 *
 * Zero dependencies.
 */

"use strict";

const fs = require("fs");
const path = require("path");

function deny(reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    },
  }) + "\n");
  process.exit(0);
}

function allow() { process.exit(0); }

/**
 * Locate the classifier. A project without one has an incomplete install, and
 * the repair is `gsd-t install-check` - not a hunt for a copy elsewhere, and
 * not silently letting every search through.
 */
function findClassifier(projectDir) {
  const inProject = path.join(projectDir, "bin", "gsd-t-code-search-classifier.cjs");
  if (fs.existsSync(inProject)) return inProject;

  const inPackage = path.join(__dirname, "..", "bin", "gsd-t-code-search-classifier.cjs");
  if (fs.existsSync(inPackage)) return inPackage;

  throw new Error(
    "This project has no copy of the search classifier at " + inProject + ", which " +
    "means its GSD-T install is incomplete. Run 'gsd-t install-check' to repair it."
  );
}

/** Thrown when the settings file exists but cannot be understood. */
class ConfigUnreadable extends Error {}

/**
 * Is the guard switched on for this project?
 * An unreadable settings file throws - assuming "on" or "off" would be a guess
 * about what the project wanted. An ABSENT file means off.
 *
 * Off by default since 2026-12-14. The guard was on everywhere on the belief that the graph
 * answers structural questions better than a search does. Measured that day on three projects
 * (Tekyz-CRM, binvoice, ATOS-V2; 36 questions; Fable 5.2): plain search and the forced graph
 * gave the same 446 files, and the forced graph took about twice the tokens, because the
 * session had to re-check graph answers that were empty and wrong. A project that wants the
 * guard writes {"enabled": true}.
 * [RULE] search-guard-is-opt-in-per-project
 */
function isEnabled(projectDir) {
  const p = path.join(projectDir, ".gsd-t", "graph-search-gate.json");
  if (!fs.existsSync(p)) return false;
  let raw;
  try {
    raw = fs.readFileSync(p, "utf8");
  } catch (e) {
    throw new ConfigUnreadable(p + " could not be read: " + e.message);
  }
  const cfg = JSON.parse(raw);
  return cfg.enabled === true;
}

// --- Command parsing -------------------------------------------------------
//
// Split a shell command into its pipeline stages, then look at each stage that
// runs a search program. A structural search buried in the middle of a pipe is
// still a structural search.

const SEARCH_PROGRAMS = new Set(["grep", "egrep", "fgrep", "rg", "ripgrep", "ag", "ack", "find", "ugrep"]);

// Flags that take a value in the NEXT argument, so that value is not the pattern.
const FLAGS_TAKING_VALUE = new Set([
  "-e", "--regexp", "-f", "--file", "--include", "--exclude", "--glob", "-g",
  "-m", "--max-count", "-A", "-B", "-C", "--after-context", "--before-context",
  "--context", "-d", "--directories", "--color", "--colour", "-t", "--type",
  "-name", "-iname", "-path", "-type", "-maxdepth", "-mindepth",
]);

/**
 * Break a command line into tokens, keeping quoted runs together and dropping
 * the quotes. Good enough for reading a search invocation; it is not a shell.
 */
function tokenize(command) {
  const tokens = [];
  let cur = "";
  let quote = null;
  let started = false;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];

    if (quote) {
      if (ch === quote) { quote = null; continue; }
      cur += ch;
      started = true;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; started = true; continue; }
    if (ch === "\\" && i + 1 < command.length) { cur += command[i + 1]; started = true; i++; continue; }
    // A newline ends a command just as `;` does. Before 2026-12-09 only a separator standing
    // alone as a token was seen, so `cd src; grep …`, a second line, and `cat a.js|grep …` all
    // hid the search behind the first word of the stage.
    if (ch === "\n") {
      if (started) { tokens.push(cur); cur = ""; started = false; }
      tokens.push(";");
      continue;
    }
    if (/\s/.test(ch)) {
      if (started) { tokens.push(cur); cur = ""; started = false; }
      continue;
    }
    if (ch === ";" || ch === "|" || ch === "&") {
      const prev = i > 0 ? command[i - 1] : "";
      const next = i + 1 < command.length ? command[i + 1] : "";
      // `2>&1`, `>&2` and `&>file` are redirections, not separators.
      const redirection = ch === "&" && (prev === ">" || next === ">");
      if (!redirection) {
        if (started) { tokens.push(cur); cur = ""; started = false; }
        if ((ch === "|" || ch === "&") && next === ch) { tokens.push(ch + ch); i++; }
        else if (ch === "|" && next === "&") { tokens.push("|"); i++; }
        else tokens.push(ch);
        continue;
      }
    }
    cur += ch;
    started = true;
  }
  if (started) tokens.push(cur);
  return tokens;
}

/** Split a token list on shell stage separators. */
function pipelineStages(tokens) {
  const SEPARATORS = new Set(["|", "||", "&&", ";", "&"]);
  const stages = [];
  let cur = [];
  for (const t of tokens) {
    if (SEPARATORS.has(t)) {
      if (cur.length) stages.push(cur);
      cur = [];
      continue;
    }
    cur.push(t);
  }
  if (cur.length) stages.push(cur);
  return stages;
}


// --- Where the pattern sits, one reader per spelling -----------------------

function hasExplicitRegexpFlag(argv) {
  for (const a of argv) {
    if (a === "-e") return true;
    if (a === "--regexp") return true;
  }
  return false;
}

function patternFromRegexpFlag(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "-e" || argv[i] === "--regexp") return argv[i + 1];
  }
  return null;
}

function patternFromNameFlag(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "-name" || argv[i] === "-iname") return argv[i + 1];
  }
  return null;
}

function firstPositional(argv) {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (FLAGS_TAKING_VALUE.has(a)) { i++; continue; }
    if (a.startsWith("-")) continue;
    return a;
  }
  return null;
}

/**
 * From one pipeline stage, work out the search program and its pattern.
 * Returns null when the stage runs no search program.
 */
function readSearchStage(stage) {
  let idx = 0;

  // Step past environment assignments and common prefixes.
  while (idx < stage.length) {
    const t = stage[idx];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) { idx++; continue; }
    if (t === "sudo" || t === "command" || t === "time" || t === "xargs" || t === "env" || t === "nohup" || t === "nice") { idx++; continue; }
    if (t === "timeout") { idx += 2; continue; } // timeout <duration> <command>
    break;
  }
  if (idx >= stage.length) return null;

  let program = path.basename(stage[idx]);
  let argStart = idx + 1;
  // `git grep` is a grep. Step over git's own options (`-C <dir>`, `-c <k=v>`) to find the subcommand.
  if (program === "git") {
    let j = idx + 1;
    while (j < stage.length && stage[j].startsWith("-")) j += (stage[j] === "-C" || stage[j] === "-c") ? 2 : 1;
    if (j >= stage.length || stage[j] !== "grep") return null;
    program = "grep";
    argStart = j + 1;
  }
  if (!SEARCH_PROGRAMS.has(program)) return null;

  const argv = stage.slice(argStart);

  // Where the pattern sits depends only on how the command was spelled. These
  // are three SPELLINGS of the same argument, not three attempts with earlier
  // ones falling back to later ones: `find` always carries it after -name,
  // grep-family tools carry it after -e when that flag is used and positionally
  // otherwise. Which reader applies is decided up front, from the command
  // itself, so nothing here substitutes for a value that went missing.
  const pattern = program === "find"
    ? patternFromNameFlag(argv)
    : (hasExplicitRegexpFlag(argv) ? patternFromRegexpFlag(argv) : firstPositional(argv));

  // A search program was invoked but no pattern could be read out of it. That
  // is NOT "no search here" - it is a search this guard could not inspect, and
  // reporting null would let it run unexamined. It is returned as unreadable so
  // the caller blocks and says so.
  if (typeof pattern !== "string") {
    return { program, pattern: null, argv, unreadable: true };
  }
  return { program, pattern, argv, unreadable: false };
}

// --- Graph availability ----------------------------------------------------
//
// A structural question needs a graph to answer it. No graph is a BLOCK with
// "build it", never a quiet permission to grep instead.

function graphStorePath(projectDir) {
  const candidates = [
    path.join(projectDir, ".gsd-t", "graphDB", "graph.db"),
    path.join(projectDir, ".gsd-t", "graph.db"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function buildNoGraphReason(found, cls) {
  return [
    "This is a structural question about code, and this project has no code graph built.",
    "",
    "  searching for: " + found.pattern,
    "  which is:      " + cls.reason,
    "",
    "Ask the graph. A graph command builds the missing index by itself, once, and then answers:",
    "",
    "  gsd-t graph who-calls <symbol>     (also: who-imports, blast-radius, body, who-uses, table)",
    "",
    "To build it without asking a question:  gsd-t graph index",
    "",
    "Grepping instead would answer a question about relationships by matching text,",
    "which is a different and wrong answer. A missing graph is a repairable condition,",
    "not a reason to fall back to grep.",
  ].join("\n");
}

// --- Database-table questions ---------------------------------------------
//
// `grep -rn "insert(scheduleEvents"` or `grep pgTable` asks about a database
// table. The graph indexes Drizzle tables (who-uses / table / blast-radius), so
// the block names those verbs and the table instead of sending the caller to
// who-calls, which has no answer for a table. [RULE] search-guard-routes-table-questions

const TABLE_BUILDER_SHAPE = /\b(pgTable|mysqlTable|sqliteTable|pgEnum)\b/;
const TABLE_OP_SHAPE = /\.?\b(from|innerJoin|leftJoin|rightJoin|fullJoin|insert|update|delete|references)\s*\\?\(\s*(?:\\?\(\s*\\?\)\s*=>\s*)?([A-Za-z_$][\w$]*)/;
const QUERY_API_SHAPE = /\bquery\\?\.([A-Za-z_$][\w$]*)/;

/** → { table: name|null, why } when the pattern reads as a table question; else null. */
function tableQuestion(pattern) {
  const p = String(pattern);
  const op = TABLE_OP_SHAPE.exec(p);
  if (op) return { table: op[2], why: "a Drizzle table operation (" + op[1] + ")" };
  const q = QUERY_API_SHAPE.exec(p);
  if (q && /\bdb\b|\btx\b/.test(p)) return { table: q[1], why: "a Drizzle relational query (db.query.<table>)" };
  if (TABLE_BUILDER_SHAPE.test(p)) return { table: null, why: "a Drizzle table declaration" };
  return null;
}

function tableRouting(tq) {
  const t = tq.table === null ? "<table>" : tq.table;
  return [
    "This reads as a database-table question (" + tq.why + "). The graph indexes tables:",
    "",
    "  gsd-t graph who-uses " + t + "            - every function / route / method that uses it",
    "  gsd-t graph who-uses " + t + " --writes   - only inserts / updates / deletes (--reads for reads)",
    "  gsd-t graph table " + t + "               - its columns and foreign keys, both directions",
    "  gsd-t graph blast-radius " + t + "        - tables that reference it + the code that uses it",
    "",
    "A table is found by its code name (scheduleEvents) or its SQL name (schedule_events).",
    "",
  ];
}

function buildStructuralReason(found, cls) {
  const lines = [];
  const tq = tableQuestion(found.pattern);
  if (tq !== null) lines.push(...tableRouting(tq));

  const symbol = cls.symbol === null ? found.pattern : cls.symbol;
  const verb = cls.verb === null ? "who-calls" : cls.verb;

  lines.push(
    "This is a structural question about code. The graph answers it; grep only matches text.",
    "",
    "  searching for: " + found.pattern,
    "  which is:      " + cls.reason,
    "",
    "Ask the graph instead:",
    "",
    "  gsd-t graph " + verb + " " + symbol,
    "",
    "Other verbs: who-imports, who-calls, body (where defined), blast-radius.",
    "A database table (Drizzle)? gsd-t graph who-uses " + symbol + "  /  gsd-t graph table " + symbol,
    "",
    "If this really is a text search - a phrase in prose, a key in config, a string in a",
    "document - scope it to the files the graph does not index, and it will run:",
    "",
    "  grep --include='*.md' --include='*.json' ..."
  );
  return lines.join("\n");
}

function buildUnclearReason(found, cls) {
  const tq = tableQuestion(found.pattern);
  return (tq === null ? [] : tableRouting(tq)).concat([
    "This search could be asking about code structure, and that has to be settled before",
    "it runs - a guess in either direction is how the graph rule stopped having teeth.",
    "",
    "  searching for: " + found.pattern,
    "  why unclear:   " + cls.reason,
    "",
    "Say which it is:",
    "",
    "  Structure (who calls, who imports, where defined):",
    "    gsd-t graph who-calls <symbol>",
    "",
    "  A database table (who reads or writes it, its columns and foreign keys):",
    "    gsd-t graph who-uses <table>   /   gsd-t graph table <table>",
    "",
    "  Text the graph does not index (.md, .json, config, prose, and .sql beyond its tables):",
    "    add --include='*.md' (or the right extensions) and run it again",
  ]).join("\n");
}


// --- A path forward after an incomplete, empty graph answer ----------------
//
// When the graph just answered [] and said its answer was incomplete, blocking
// the grep with "ask the graph" sends the caller back to the answer that failed
// them - a dead end. The query CLI records that answer; this names what IS
// allowed next: open the files holding the unresolved call sites (Read is not
// blocked), and re-index so SCIP can resolve them. This is a message, not a
// bypass - the search itself stays blocked.
// [RULE] incomplete-empty-answer-names-a-path-forward

const INCOMPLETE_MARKER_MAX_AGE_MS = 30 * 60 * 1000;

/** Throws when the marker exists but cannot be read - the caller denies with that. */
function incompleteAnswerNote(projectDir) {
  const file = path.join(projectDir, ".gsd-t", "graphDB", "last-incomplete-answer.json");
  if (!fs.existsSync(file)) return "";
  const m = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!m || Date.now() - Date.parse(m.ts) > INCOMPLETE_MARKER_MAX_AGE_MS) return "";
  const lines = [
    "",
    "",
    "The graph's last answer (" + m.verb + " " + m.target + ") was EMPTY and marked incomplete:",
    "  " + (m.note || "some call edges are unresolved"),
    "",
    "Allowed path forward:",
  ];
  const sites = m.unresolvedCallSites;
  if (sites && Array.isArray(sites.files) && sites.files.length) {
    lines.push("  1. Open these files with the Read tool - they hold " + sites.count +
      " unresolved call site(s) naming the target:");
    for (const f of sites.files.slice(0, 10)) lines.push("       " + f);
    if (sites.files.length > 10) lines.push("       ... (" + sites.files.length + " files; full list in the query's coverage.unresolvedCallSites)");
  } else {
    lines.push("  1. gsd-t graph body <symbol>  - read the definition, then Read the files that import its module");
    lines.push("     (gsd-t graph who-imports <file>)");
  }
  lines.push("  2. gsd-t graph status  - lists files missing from SCIP; gsd-t graph index re-resolves them");
  return lines.join("\n");
}

/** The note, or a deny naming why the marker could not be read. */
function pathForwardOrDeny(projectDir) {
  try {
    return incompleteAnswerNote(projectDir);
  } catch (e) {
    deny("The graph's last incomplete-answer record (.gsd-t/graphDB/last-incomplete-answer.json) " +
      "could not be read: " + e.message + "\n\nDelete it and re-run the graph query.");
  }
}

// --- Recording the decision ------------------------------------------------
//
// One line per block, into the same ledger the graph's own tooling writes. The
// Stop-time report reads these to spot a turn that hit structural questions and
// never asked the graph. Writing it must never change the decision, so a sink
// failure is swallowed here and nowhere else in this file.

function recordBlock(projectDir, program, pattern, verdict) {
  try {
    const dir = path.join(projectDir, ".gsd-t", "graphDB", "logs");
    if (!fs.existsSync(dir)) return;
    let names = fs.readdirSync(dir)
      .filter((n) => n.startsWith("graph-events-") && n.endsWith(".jsonl"));
    if (names.length === 0) return;
    names.sort();
    const file = path.join(dir, names[names.length - 1]);
    const line = JSON.stringify({
      kind: "search-blocked",
      ts: new Date().toISOString(),
      program,
      verdict,
      patternShape: String(pattern).slice(0, 120),
      consumer: "search-guard",
    });
    fs.appendFileSync(file, line + "\n");
  } catch (e) {
    // The block still happens - the decision is made above and does not depend
    // on this record. But the failure is SAID, not swallowed: the Stop-time
    // report reads these lines, so a ledger that silently stopped accepting
    // them would make that report quietly under-count and look clean.
    // stderr, because stdout carries the permission decision.
    process.stderr.write(
      "[GSD-T GRAPH] the search-block record could not be written (" + e.message + "). " +
      "The search was still blocked; the Stop-time graph-use report will under-count.\n"
    );
  }
}

function main() {
  let input = "";
  let done = false;

  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { input += c; });
  process.stdin.on("end", () => {
    if (done) return;
    done = true;
    decide(input);
  });

  // A payload that never arrives is not a search to judge. Exiting 0 here is
  // "nothing was asked", not "a failure was ignored".
  setTimeout(() => {
    if (done) return;
    done = true;
    decide(input);
  }, 4000);
}

function decide(raw) {
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    // No readable payload means no search to classify. Not applicable.
    allow();
    return;
  }

  const toolName = payload.tool_name;
  if (toolName !== "Bash" && toolName !== "Grep") { allow(); return; }

  const projectDir = typeof payload.cwd === "string" ? payload.cwd : process.cwd();

  // Not a GSD-T project - this rule is GSD-T's, so it does not apply.
  if (!fs.existsSync(path.join(projectDir, ".gsd-t"))) { allow(); return; }

  let enabled;
  try {
    enabled = isEnabled(projectDir);
  } catch (e) {
    deny(
      "The graph-search gate's settings could not be read, so it cannot be known whether " +
      "this search is allowed: " + e.message + "\n\n" +
      "Fix or delete .gsd-t/graph-search-gate.json."
    );
    return;
  }
  if (!enabled) { allow(); return; }

  let classifySearch;
  try {
    const mod = require(findClassifier(projectDir));
    classifySearch = mod.classifySearch;
  } catch (e) {
    deny("The graph-search gate could not load its classifier: " + e.message);
    return;
  }

  // Gather the search stages this call would run.
  const found = [];
  if (toolName === "Grep") {
    const gi = payload.tool_input;
    if (!gi) { allow(); return; }
    const argv = [];
    if (typeof gi.glob === "string") { argv.push("--glob", gi.glob); }
    if (typeof gi.path === "string") { argv.push(gi.path); }
    if (typeof gi.type === "string") { argv.push("-t" + gi.type); }
    if (typeof gi.pattern !== "string") { allow(); return; }
    found.push({ program: "rg", pattern: gi.pattern, argv });
  } else {
    const command = payload.tool_input === undefined ? undefined : payload.tool_input.command;
    if (typeof command !== "string") { allow(); return; }
    for (const stage of pipelineStages(tokenize(command))) {
      const s = readSearchStage(stage);
      if (s !== null) found.push(s);
    }
  }

  if (found.length === 0) { allow(); return; }

  const hasGraph = graphStorePath(projectDir) !== null;

  for (const f of found) {
    // A search whose pattern could not be read is a search that cannot be
    // judged. It blocks: letting it through would be deciding it is safe on
    // the strength of evidence that could not be gathered.
    if (f.unreadable === true) {
      deny(
        "A " + f.program + " search was invoked but this guard could not read what it " +
        "searches for, so it cannot tell whether the code graph should answer it instead.\n\n" +
        "Rewrite it so the pattern is a plain argument (or use -e <pattern>), or ask the " +
        "graph directly:\n\n  gsd-t graph who-calls <symbol>"
      );
      return;
    }

    let cls;
    try {
      cls = classifySearch({ pattern: f.pattern, argv: f.argv, program: f.program });
    } catch (e) {
      deny("The graph-search gate could not classify this search: " + e.message);
      return;
    }

    if (cls.verdict === "structural") {
      recordBlock(projectDir, f.program, f.pattern, "structural");
      if (hasGraph) deny(buildStructuralReason(f, cls) + pathForwardOrDeny(projectDir));
      else deny(buildNoGraphReason(f, cls));
      return;
    }
    if (cls.verdict === "unclear") {
      recordBlock(projectDir, f.program, f.pattern, "unclear");
      deny(buildUnclearReason(f, cls) + (hasGraph ? pathForwardOrDeny(projectDir) : ""));
      return;
    }
  }

  allow();
}

main();
