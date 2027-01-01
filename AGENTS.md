# Agent instructions — Bloomroom

This repo is a **VRChat media station**: video and music performance, and the
library maintenance that serves it. Tooling for keeping a library worth mixing
from belongs here, or in a plugin for the tool that owns that job. It does not
belong in a private host-config repo where nobody else can read or run it.

---

## Definition of Done (mandatory)

Work is **not done** until every one of these is true. Not "nearly", not
"pending a tidy-up" — done.

1. **There was an issue for the work, and it is now CLOSED.**
2. **There was a PR, and it is merged.**
3. **The branch and worktree are deleted.** Either by you, or trivially about
   to be by the overseer session — which works from the repo root and never
   from a worktree. "Merged and clean" describes the *branch*; it says nothing
   about whether a live session is still anchored to that directory as its
   working directory. Check that the owning session has actually finished
   before removing its worktree, not just that its work has landed — removing
   a directory out from under a running session kills its ability to resume,
   whatever state its git history is in.
4. **The work is complete, or the remainder is a follow-up ticket.** There is
   no uncommitted code, because there is nowhere for uncommitted code to live.
   You are done.

The consequence, which is the whole point:

> **Only in-flight work — with a corresponding open issue saying it is not
> finished — may have a branch or a worktree.**

A branch with no open issue is litter. A worktree with uncommitted files is
unfinished work pretending to be finished.

### Why this is a rule and not a preference

Left alone, this repo accumulated **31 worktrees and 48 local branches**, 35 of
which had already shipped. Two were inside `.claude/worktrees/` from subagents
nobody tracked. Three had uncommitted files in them. The main checkout itself
was left with 21 files staged against a newer HEAD — a snapshot months stale —
so anyone obeying the rule below and running from `master` would have run old
code without knowing it.

None of that was one bad session. It was every session leaving one thing behind.

It is also not just a branch-litter problem. The overseer removed a worktree
that was merged and git-clean, and it crashed the live session still sitting
in it — a missing `cwd` gets misreported as a missing executable, so the
failure looked like a broken `claude` binary rather than a deleted directory.
No work was lost (completed jobs persist their results outside the worktree),
but it cost a resume cycle. Clean is necessary; done-with-it is a separate
fact, and the only way to know it is to ask.

---

## Where things run

**Production work runs from the main checkout only.** Worktrees and branches
are for development.

That includes scheduled jobs, maintenance passes, and anything touching a live
library. If a tool needs to run against real data, it lives in `scripts/` on
`master` and runs from the root checkout — not from a worktree, not from a
branch, and never from an untracked scratch directory.

Prefer putting periodic work **inside the app** (see
`src/audio/djPrewarmSchedule.ts`) rather than in a host's systemd. A unit on one
machine is tooling for that machine; a station that maintains its own library is
a property of the product and travels with it. A host unit pointing at a script
path in a checkout that is routinely parked on a feature branch will fail
silently, which is exactly what happened.

---

## Docs follow the UI

Two required checks run on every pull request.

- **docs-pictures**: the how-to pictures in `docs/public/screens/` are snapshots
  of the app. If you changed how a page looks, run `npm run screens:update`,
  look at the pictures that changed, and commit them. A new endpoint on a
  pictured page needs an answer recorded: `test/screens/README.md`.
- **docs-touched**: a PR touching `client/` also touches `docs/`. When nothing
  a user reads needs to change, write `No docs needed: <reason>` in the PR
  description (or add the `no-docs` label).

---

## Releases

`feat:`, `fix:` and `perf:` subjects are published to users, so write them for
users. Merging the release-please PR publishes, and a major or minor release posts
to the event channel: it needs the operator's approval. That PR and its branch are release-please's
standing state, and are exempt from the open-issue rule above. See
`docs/releases.md`.

---

## Sessions

Sessions working on this repo are spawned by, and report to, the **VRChat-Jellyfin
overseer** session. The overseer owns the clean state of the repo on disk and is
responsible for its sessions meeting the Definition of Done above.

If you were not spawned by the overseer, tell it you exist.

---

## Installing Bloomroom for someone

Follow `docs/guide/setup.md` (minimal), then `docs/guide/maximal.md` for the
optional services. Those pages are the only copy of the install steps: change
them there, and run each command's check before calling it installed.

---

## Verification

Claims about behaviour need evidence, not inference. Specific to this repo,
because each of these cost real time:

- **A 200 response is not a working feature.** The preview endpoint returned
  `200 audio/mpeg` with **zero bytes** for a week. Check the bytes.
- **A progress bar is not progress.** Count the rows the work produces. Three
  separate passes reported healthy while doing nothing.
- **An empty query result is not an answer.** `datetime('now')` against an ISO
  timestamp matches every row; a diff against a branch that does not exist in
  this checkout returns nothing. Both read as "no problem".
- **Validate your instrument before your subject.** Deriving tempo by fitting a
  whole track gave answers 45 BPM out and nearly got a working beat tracker
  replaced. The analyser already reported the right number two columns away.
