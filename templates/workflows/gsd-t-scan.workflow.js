// GSD-T scan — one reviewer per slice, one doc-drift check, one merge.
//
// Everything decided before a reviewer reads a line is done by a program,
// `gsd-t scan-plan`: whether there is code, whether the graph is usable (a missing
// or broken index is rebuilt once, else the scan stops), and how the code is cut
// into slices. The command runs that program and passes its result here as `args`.
// This script only fans the reading out and merges what comes back.
//
// What it no longer does (v6.11.10): no model sizes the code or proposes the cut, no
// relay agent runs a command, no model is hard-coded here, and no documents are written —
// living docs go stale, and the graph answers structure questions live. Docs that
// disagree with the code are reported as findings instead.
//
// Runtime: the Workflow sandbox gives agent/parallel/pipeline/log/phase/budget/args
// only. No require, fs, path, child_process, process or Date. `args` may arrive as a
// JSON string.
//
// args:
//   projectDir  absolute path of the project
//   planPath    absolute path of .gsd-t/scan/plan.json (written by `gsd-t scan-plan`)
//   slices      [{ key, files, lines, testLines, model? }] — the plan summary; file lists live in planPath.
//               `model` is the lead session's choice for that slice; left out = the session's model.
//   docsModel   optional model for the doc-drift check; left out = the session's model
//   totals      { files, lines, slices }

export const meta = {
  name: "gsd-t-scan",
  description: "GSD-T scan: one reviewer per slice of the code, a doc-drift check, then one merge into the tech-debt register",
  phases: [
    { title: "Review", detail: "one reviewer per slice reads every file in it; one more checks the docs against the code" },
    { title: "Merge", detail: "dedupe, rank worst first, write .gsd-t/techdebt.md" },
  ],
};

const _args = typeof args === "string" ? JSON.parse(args) : args;
const projectDir = _args && _args.projectDir;
const planPath = _args && _args.planPath;
const slices = _args && Array.isArray(_args.slices) ? _args.slices : null;

if (typeof projectDir !== "string" || projectDir.charAt(0) !== "/") {
  return { status: "failed", reason: "bad-args", detail: "args.projectDir must be the project's absolute path" };
}
if (typeof planPath !== "string" || planPath.charAt(0) !== "/") {
  return { status: "failed", reason: "bad-args", detail: "args.planPath must be the absolute path of .gsd-t/scan/plan.json — run `gsd-t scan-plan` first" };
}
if (slices === null || slices.length === 0) {
  return { status: "failed", reason: "bad-args", detail: "args.slices must be the slice list `gsd-t scan-plan` printed" };
}

// The lead session chooses the model per slice (the command says how). This script only
// refuses a name it does not know, so a typo cannot silently become the session's model.
const MODELS = ["haiku", "sonnet", "opus", "fable"];
const badModel = slices.find((s) => s.model !== undefined && !MODELS.includes(s.model));
if (badModel) {
  return { status: "failed", reason: "bad-args", detail: `slice "${badModel.key}" names model "${badModel.model}"; use one of ${MODELS.join(", ")} or leave model out for the session's model` };
}
if (_args.docsModel !== undefined && !MODELS.includes(_args.docsModel)) {
  return { status: "failed", reason: "bad-args", detail: `docsModel "${_args.docsModel}" is not one of ${MODELS.join(", ")}` };
}
function withModel(opts, model) {
  if (model !== undefined) opts.model = model;
  return opts;
}

const q = (v) => `'${String(v).replace(/'/g, "'\\''")}'`;
const cd = `cd ${q(projectDir)} && `;
const SEVERITIES = ["critical", "high", "medium", "low"];

const FINDINGS_SCHEMA = {
  type: "object",
  required: ["slice", "filesRead", "filesNotRead", "findings"],
  properties: {
    slice: { type: "string" },
    filesRead: { type: "integer", description: "how many of the slice's files you read in full" },
    filesNotRead: {
      type: "array",
      description: "every file in the slice you did not read in full, with the reason",
      items: { type: "object", required: ["file", "reason"], properties: { file: { type: "string" }, reason: { type: "string" } } },
    },
    findings: {
      type: "array",
      items: {
        type: "object",
        required: ["title", "severity", "category", "file", "line", "howItBreaks", "fix"],
        properties: {
          title: { type: "string", description: "plain words: what is wrong" },
          severity: { type: "string", enum: SEVERITIES },
          category: { type: "string", description: "security | correctness | data-integrity | hidden-failure | dead-code | duplication | doc-drift | other" },
          file: { type: "string", description: "path from the project root" },
          line: { type: "integer" },
          howItBreaks: { type: "string", description: "the input or state, and the wrong result it leads to" },
          fix: { type: "string", description: "the direction of the fix, one or two sentences" },
        },
      },
    },
  },
};

const REVIEW_RULES = [
  `What to look for, in this order: security holes; code that gives a wrong result; data that can be lost or corrupted; failures the code hides (a catch that carries on, a default that papers over an error); then dead code and duplicated logic.`,
  `Report only a defect you confirmed in the code. For each one give the file, the line, and how it breaks: the input or state, and the wrong result. No style remarks, no "consider", nothing you could not point to.`,
  `Answer structure questions with the code graph, not with grep: \`${cd}gsd-t graph who-calls <symbol>\`, \`${cd}gsd-t graph who-imports <file>\`, \`${cd}gsd-t graph blast-radius <file>\`, \`${cd}gsd-t graph body <function>\`. Use it to check who is affected before you set a severity, and to confirm code is unused before you call it dead.`,
  `Severity: critical = exploitable now, or losing or corrupting data; high = wrong results on a normal path; medium = wrong results on an edge path, or a failure that is hidden; low = dead code, duplication, minor.`,
  `Change nothing. This is a read-only review.`,
];

function reviewPrompt(slice) {
  return [
    `You are reviewing one slice of the project at \`${projectDir}\`: slice \`${slice.key}\`, ${slice.files} files, ${slice.lines} lines.`,
    ``,
    `Your file list (run this, it prints one path per line):`,
    `\`${cd}node -e "const p=require(process.argv[1]);console.log(p.slices.find(s=>s.key===process.argv[2]).files.join('\\n'))" ${q(planPath)} ${q(slice.key)}\``,
    ``,
    `Read every file on that list in full. The slice was sized so that one reviewer can. Nobody else reads these files, so a file you skip is a file the scan never saw.`,
    ``,
    ...REVIEW_RULES,
    ``,
    `Return: \`slice\` = "${slice.key}", \`filesRead\` = how many you read in full, \`filesNotRead\` = every file you did not finish, each with its reason (an empty list when you read them all), and \`findings\`.`,
  ].join("\n");
}

const DRIFT_PROMPT = [
  `Check the documents of the project at \`${projectDir}\` against its code. Read \`README.md\`, \`CLAUDE.md\` and every \`.md\` file under \`docs/\` (skip any that do not exist).`,
  ``,
  `For each factual claim a reader would act on — a command, a file or folder path, a setting, how a feature behaves, what the stack is — check the code. Report each claim the code contradicts as a finding with category "doc-drift": \`file\` and \`line\` are where the DOCUMENT makes the claim, \`howItBreaks\` says what the document claims and what the code does, \`fix\` says which one to change if that is clear.`,
  ``,
  `Do not report missing documentation, wording or style. Only a claim that is false.`,
  ``,
  REVIEW_RULES[2],
  REVIEW_RULES[4],
  ``,
  `Return: \`slice\` = "docs", \`filesRead\` = how many documents you read, \`filesNotRead\` = any you could not finish with the reason, and \`findings\`.`,
].join("\n");

phase("Review");
log(`scan: ${slices.length} slice(s), ${_args.totals ? _args.totals.files : "?"} files — one reviewer each, plus a doc-drift check`);

const jobs = slices.map((s) => () => agent(reviewPrompt(s), withModel({ label: `review:${s.key}`, phase: "Review", schema: FINDINGS_SCHEMA }, s.model)));
jobs.push(() => agent(DRIFT_PROMPT, withModel({ label: "review:docs", phase: "Review", schema: FINDINGS_SCHEMA }, _args.docsModel)));
const onOther = slices.filter((s) => s.model !== undefined);
if (onOther.length > 0) log(`models: ${onOther.map((s) => `${s.key} → ${s.model}`).join(", ")}; every other slice and the merge → the session's model`);
const results = await parallel(jobs);

// A reviewer that returned nothing leaves its slice unread. The scan stops here and
// names the slices; re-running with resumeFromRunId re-runs only those.
const failed = [];
results.forEach((r, i) => {
  const key = i < slices.length ? slices[i].key : "docs";
  if (!r || !Array.isArray(r.findings)) failed.push(key);
});
if (failed.length > 0) {
  log(`⛔ ${failed.length} reviewer(s) returned nothing: ${failed.join(", ")} — no register written`);
  return {
    status: "failed", reason: "slices-failed", failedSlices: failed,
    detail: "these slices were not reviewed, so no register was written. Re-run the Workflow with resumeFromRunId: finished reviewers replay from cache and only these run again.",
  };
}

const sliceResults = results.slice(0, slices.length);
const filesPlanned = slices.reduce((n, s) => n + s.files, 0);
const filesRead = sliceResults.reduce((n, r) => n + (Number.isInteger(r.filesRead) ? r.filesRead : 0), 0);
const filesNotRead = sliceResults.flatMap((r) => (Array.isArray(r.filesNotRead) ? r.filesNotRead.map((f) => ({ slice: r.slice, file: f.file, reason: f.reason })) : []));
const findings = results.flatMap((r) => r.findings.map((f) => ({ ...f, slice: r.slice })));
log(`review done: ${findings.length} finding(s); ${filesRead} of ${filesPlanned} files read in full${filesNotRead.length ? `, ${filesNotRead.length} not finished` : ""}`);

const findingsJson = JSON.stringify(findings);
const MERGE_LIMIT = 600000;
if (findingsJson.length > MERGE_LIMIT) {
  return {
    status: "failed", reason: "too-many-findings-for-one-merge", findings: findings.length,
    detail: `the findings are ${findingsJson.length} characters, over the ${MERGE_LIMIT} one merge step can take. Nothing was written. Scan the project in parts (pass a sub-folder as --project to gsd-t scan-plan).`,
  };
}

phase("Merge");
const MERGE_SCHEMA = {
  type: "object",
  required: ["registerPath", "counts", "tdRange"],
  properties: {
    registerPath: { type: "string" },
    archivePath: { type: "string", description: "where the previous register was moved, or an empty string when there was none" },
    counts: {
      type: "object",
      required: ["critical", "high", "medium", "low", "total"],
      properties: { critical: { type: "integer" }, high: { type: "integer" }, medium: { type: "integer" }, low: { type: "integer" }, total: { type: "integer" } },
    },
    tdRange: { type: "string", description: `like "TD-12..TD-40", or "none" when there are no findings` },
    merged: { type: "integer", description: "how many raw findings were folded into another as the same defect" },
  },
};

const merge = await agent(
  [
    `Write the tech-debt register for the project at \`${projectDir}\` from the scan findings below. Work inside that folder: every command starts with \`${cd}\`.`,
    ``,
    `1. If \`.gsd-t/techdebt.md\` exists, read it and note the highest TD number in it, then move it to \`.gsd-t/scan/archive/techdebt-<stamp>.md\`, where <stamp> is the output of \`date +%Y%m%d-%H%M\` (create the folder first). New items continue the numbering. No previous register → start at TD-1.`,
    `2. Merge findings that are the same defect (same root, not merely similar): keep the clearest wording and list every location.`,
    `3. Order: critical, then high, medium, low; within a severity, security first, and the widest reach first.`,
    `4. Write \`.gsd-t/techdebt.md\`:`,
    `   - a header: the date and time from \`date "+%Y-%m-%d %H:%M %Z"\`, "${filesRead} of ${filesPlanned} code files read in full across ${slices.length} slice(s)", and the count per severity;`,
    filesNotRead.length > 0
      ? `   - a "Not fully read" section listing these files with their reasons, so the gap is visible: ${JSON.stringify(filesNotRead)}`
      : `   - no "Not fully read" section: every planned file was read;`,
    `   - one section per severity that has items. Each item: \`### TD-<n>: <title in plain words>\`, then **What breaks:** (plain language first; a technical term rides alongside, never instead), **Where:** \`file:line\` for every location, **Fix:**, **Category:**.`,
    `   - last, a "Fix together" section: groups of items that share one root and should be fixed as one piece of work, each with the TD numbers and the shared root. Leave the section out when nothing groups.`,
    `   - no findings at all → the header and one line saying the scan found no confirmed defects.`,
    `5. Do not add, drop or soften a finding, and do not re-rank a severity without saying why in the item.`,
    ``,
    `Return the register path, the archive path (an empty string if there was no previous register), the counts, the TD range and how many findings you merged.`,
    ``,
    `FINDINGS (${findings.length}):`,
    findingsJson,
  ].join("\n"),
  { label: "merge:register", phase: "Merge", schema: MERGE_SCHEMA }
);

if (!merge || typeof merge.registerPath !== "string" || !merge.counts) {
  return {
    status: "failed", reason: "merge-failed", findings: findings.length,
    detail: "the reviewers finished but the register was not written. Re-run the Workflow with resumeFromRunId: the reviews replay from cache and only the merge runs again.",
  };
}

return {
  status: "complete",
  slices: slices.length,
  filesPlanned,
  filesRead,
  filesNotRead,
  findings: findings.length,
  merged: Number.isInteger(merge.merged) ? merge.merged : 0,
  counts: merge.counts,
  tdRange: merge.tdRange,
  registerPath: merge.registerPath,
  archivePath: merge.archivePath ? merge.archivePath : null,
  models: slices.map((s) => ({ slice: s.key, model: s.model !== undefined ? s.model : "session" })),
};
