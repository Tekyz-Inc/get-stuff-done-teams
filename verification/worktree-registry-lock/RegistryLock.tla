---------------------------- MODULE RegistryLock ----------------------------
(* Model of the lock around .gsd-t/worktrees.json.                          *)
(* Code: bin/gsd-t-worktree-lifecycle.cjs                                    *)
(*   updateRegistry, tryLock, writeRegistry.                                *)
(* clearIfOrphaned was removed from that code; its steps stay here behind   *)
(* ClearOrphans = TRUE as a control that must break both rules.             *)
(* Each action below is ONE file-system call in that code, so anything the  *)
(* code does in two calls can be interleaved here by another writer.        *)
(* Every writer is its own process (one `gsd-t` run) recording one branch.  *)

CONSTANTS
  Writers,       \* the processes calling recordWorktree at the same time
  ClearOrphans,  \* FALSE = the code as written; TRUE = the removed clearIfOrphaned (control)
  NoPid          \* "no pid in the lock file" / "no lock file"

VARIABLES
  lock,      \* the file worktrees.json.lock, by PATH: who created it, pid written yet?
  pc,        \* where each writer is in the code
  seen,      \* the pid a waiting writer read out of the lock file
  registry,  \* the entries in worktrees.json
  snap       \* the copy of the registry a writer read before changing it

vars == <<lock, pc, seen, registry, snap>>

Absent == [creator |-> NoPid, hasPid |-> FALSE]

\* A process is alive until it has exited, normally or by an uncaught error.
Dead(w)  == pc[w] \in {"exited", "failed", "failed_after_write"}
Alive(w) == ~Dead(w)

Init ==
  /\ lock = Absent
  /\ pc = [w \in Writers |-> "try"]
  /\ seen = [w \in Writers |-> NoPid]
  /\ registry = {}
  /\ snap = [w \in Writers |-> {}]

\* tryLock: fs.openSync(lock, 'wx') — creates the file or fails with EEXIST.
\* On EEXIST the code returns null, pauses and tries again; it touches the
\* lock file in no other way. (The control goes on to clearIfOrphaned.)
TryOpen(w) ==
  /\ pc[w] = "try"
  /\ IF lock = Absent
       THEN /\ lock' = [creator |-> w, hasPid |-> FALSE]
            /\ pc' = [pc EXCEPT ![w] = "writepid"]
       ELSE /\ lock' = lock
            /\ pc' = [pc EXCEPT ![w] = IF ClearOrphans THEN "exists" ELSE "try"]
  /\ UNCHANGED <<seen, registry, snap>>

\* tryLock: fs.writeSync(fd, pid). It writes through the open file, so it
\* reaches the path only while the file at the path is still this writer's.
WritePid(w) ==
  /\ pc[w] = "writepid"
  /\ lock' = IF lock.creator = w THEN [lock EXCEPT !.hasPid = TRUE] ELSE lock
  /\ pc' = [pc EXCEPT ![w] = "read"]
  /\ UNCHANGED <<seen, registry, snap>>

\* CONTROL ONLY (removed code), this action and the next three.
\* clearIfOrphaned: fs.existsSync(lock). Gone -> return, pause, try again.
Exists(w) ==
  /\ pc[w] = "exists"
  /\ pc' = [pc EXCEPT ![w] = IF lock = Absent THEN "try" ELSE "readpid"]
  /\ UNCHANGED <<lock, seen, registry, snap>>

\* clearIfOrphaned: fs.readFileSync(lock). A missing file throws ENOENT,
\* which nothing catches, so the process exits non-zero.
ReadPid(w) ==
  /\ pc[w] = "readpid"
  /\ IF lock = Absent
       THEN /\ pc' = [pc EXCEPT ![w] = "failed"]
            /\ seen' = seen
       ELSE /\ seen' = [seen EXCEPT ![w] = IF lock.hasPid THEN lock.creator ELSE NoPid]
            /\ pc' = [pc EXCEPT ![w] = "judge"]
  /\ UNCHANGED <<lock, registry, snap>>

\* clearIfOrphaned: no pid read -> fs.statSync(lock) (ENOENT if gone), and a
\* young lock is left alone. A pid read -> pidAlive(pid): dead means "orphan".
Judge(w) ==
  /\ pc[w] = "judge"
  /\ pc' = [pc EXCEPT ![w] =
       IF seen[w] = NoPid
         THEN (IF lock = Absent THEN "failed" ELSE "try")
         ELSE (IF Alive(seen[w]) THEN "try" ELSE "steal")]
  /\ UNCHANGED <<lock, seen, registry, snap>>

\* clearIfOrphaned: fs.unlinkSync(lock) — removes whatever file is at the
\* path NOW, which need not be the one whose pid was read.
Steal(w) ==
  /\ pc[w] = "steal"
  /\ IF lock = Absent
       THEN /\ pc' = [pc EXCEPT ![w] = "failed"]
            /\ lock' = lock
       ELSE /\ lock' = Absent
            /\ pc' = [pc EXCEPT ![w] = "try"]
  /\ UNCHANGED <<seen, registry, snap>>

\* updateRegistry: readRegistry(main).
Read(w) ==
  /\ pc[w] = "read"
  /\ snap' = [snap EXCEPT ![w] = registry]
  /\ pc' = [pc EXCEPT ![w] = "write"]
  /\ UNCHANGED <<lock, seen, registry>>

\* updateRegistry: change(reg) + writeRegistry (temp file, then one rename).
Write(w) ==
  /\ pc[w] = "write"
  /\ registry' = snap[w] \cup {w}
  /\ pc' = [pc EXCEPT ![w] = "unlock"]
  /\ UNCHANGED <<lock, seen, snap>>

\* updateRegistry finally: fs.unlinkSync(lock) — by path, so it removes
\* another writer's lock if this one's was taken, and throws if none is there.
\* In the code as written only this step removes a lock, so neither happens.
Unlock(w) ==
  /\ pc[w] = "unlock"
  /\ IF lock = Absent
       THEN /\ pc' = [pc EXCEPT ![w] = "failed_after_write"]
            /\ lock' = lock
       ELSE /\ lock' = Absent
            /\ pc' = [pc EXCEPT ![w] = "done"]
  /\ UNCHANGED <<seen, registry, snap>>

\* The process ends some time after its last file call.
Exit(w) ==
  /\ pc[w] = "done"
  /\ pc' = [pc EXCEPT ![w] = "exited"]
  /\ UNCHANGED <<lock, seen, registry, snap>>

Finished == \A w \in Writers : Dead(w)

Next ==
  \/ \E w \in Writers :
       TryOpen(w) \/ WritePid(w) \/ Exists(w) \/ ReadPid(w) \/ Judge(w)
         \/ Steal(w) \/ Read(w) \/ Write(w) \/ Unlock(w) \/ Exit(w)
  \/ (Finished /\ UNCHANGED vars)

Spec == Init /\ [][Next]_vars

\* RULE 1 — every recorded entry stays recorded.
\* Source: the comment on updateRegistry, "two sessions recording at once
\* cannot drop each other's entries".
Wrote(w) == pc[w] \in {"unlock", "done", "exited", "failed_after_write"}
NoLostEntry == \A w \in Writers : Wrote(w) => w \in registry

\* RULE 2 — a writer never fails just because the lock was busy.
\* Source: test "registry: parallel writers all land (lock)", which rejects
\* any writer that exits non-zero.
NoSpuriousFailure == \A w \in Writers : pc[w] \notin {"failed", "failed_after_write"}
=============================================================================
