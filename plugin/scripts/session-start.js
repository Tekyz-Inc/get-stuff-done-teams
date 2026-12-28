#!/usr/bin/env node
// Session start: shows the user the date and time, and the work that exists only
// on this computer. Claude gets the same text, with the full list.
"use strict";
const path = require("path");
const { spawnSync } = require("child_process");

const SHOWN = 8;
const run = (rel) => spawnSync(process.execPath, [path.join(__dirname, "..", rel)], { encoding: "utf8" });

const now = run("scripts/clock.js").stdout.trim();
const work = run("bin/unpushed-work");
// Exit 1 with a list means work was found; anything on stderr means the check itself failed.
const text = work.stderr ? `The unpushed-work check failed: ${work.stderr.trim()}` : work.stdout.trim();

const lines = text ? text.split("\n") : [];
const more = lines.length - 1 - SHOWN;
const shown = more > 0 ? [...lines.slice(0, SHOWN + 1), `  and ${more} more: ask Claude for the full list`] : lines;

console.log(JSON.stringify({
  systemMessage: [now.replace("[GSD-T NOW] ", ""), ...shown].join("\n"),
  hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: [now, ...lines].join("\n") },
}));
