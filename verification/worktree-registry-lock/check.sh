#!/usr/bin/env bash
# Model-checks the worktree registry lock, then replays each known failing path
# against the real code. Exit 0 = both rules hold for the code as written.
# Needs: a working Java (set JAVA to its path if `java` on PATH is not one).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
java_bin="${JAVA:-java}"
"$java_bin" -version >/dev/null 2>&1 || { echo "HALT: '$java_bin' is not a working Java. Set JAVA=/path/to/java." >&2; exit 2; }

ver="1.7.4"
sha="936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88"
jar="$HOME/.cache/gsd-t/tla2tools-$ver.jar"
if [ ! -f "$jar" ]; then
  mkdir -p "$(dirname "$jar")"
  curl -fsSL -o "$jar" "https://github.com/tlaplus/tlaplus/releases/download/v$ver/tla2tools.jar"
fi
echo "$sha  $jar" | shasum -a 256 -c - >/dev/null || { echo "HALT: $jar does not match the pinned checksum." >&2; exit 2; }

work="$(mktemp -d)"
run() { # run <config> -> prints the checker's verdict line; returns TLC's exit code
  local rc=0
  (cd "$here" && "$java_bin" -XX:+UseParallelGC -cp "$jar" tlc2.TLC -metadir "$work/$1" -config "$1.cfg" RegistryLock.tla) >"$work/$1.out" 2>&1 || rc=$?
  return $rc
}
verdict() { # verdict <config> <label>
  local rc=0; run "$1" || rc=$?
  case $rc in
    0)  echo "HOLDS     $2" ;;
    12) echo "VIOLATED  $2   (trace: $work/$1.out)"; failed=1 ;;
    *)  echo "HALT: the checker itself failed on $1 (exit $rc): $work/$1.out" >&2; exit 2 ;;
  esac
}
failed=0
echo "Code as written (3 writers):"
verdict lost-entry        "Rule 1 — every recorded entry stays recorded"
verdict busy-lock-failure "Rule 2 — a writer never fails just because the lock was busy"
code_failed=$failed; failed=0
echo "Same lock without clearIfOrphaned (4 writers) — shows the check can pass:"
verdict no-orphan-clearing "Rules 1 and 2"
[ $failed -eq 0 ] || { echo "HALT: the control variant must hold; the model is wrong." >&2; exit 2; }
echo "Replay of each failing path in the real code:"
node "$here/replay-in-code.cjs" "$repo/bin/gsd-t-worktree-lifecycle.cjs"
exit $code_failed
