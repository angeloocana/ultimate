# Agent-facing text: claim ledger (fork-owned spans)

Text baseline `b5c6ab6dd52a01e6f01186b69b53ebf239855433`, pinned upstream `6619207952ae55ebe80b2dbc7ab6955a462ed50c`.
Read-only audit: no corpus file is changed by this ledger.

## Scope and method

- **Corpus:** 139 tracked Markdown files at the baseline. Match `git ls-tree -r --name-only <baseline>` against
  `^(AGENTS\.md|README\.md|docs/.*\.md|extensions/[^/]+/README\.md|extensions/dream/DREAM\.md|(\.ultimate/)?(skills|agents)/.*\.md|extensions/[^/]+/agents/.*\.md)$`.
  Excluded: `CLAUDE.md` (symlink), `.ultimate/README.md` (adjacent), `.ultimate/spare-work.md` and machine overlays.
- **Fork-owned text:** 31 files differ from upstream: 2 fork-only skills and 29 shared files with fork hunks. The 108
  byte-identical files are upstream-owned and out of this ledger.
- **Spans:** the union of current-side hunks of `git diff -U0 <upstream> <baseline>` over the corpus: **67 spans,
  293 lines** (122 in the two fork-only skills, 171 in shared files; 40 of the 293 are blank). Every span below is
  listed with its line range; the counts table is checked against that list.
- **Mixed lines:** a word diff (`--word-diff=porcelain`) separates unchanged upstream words from fork words. Lines
  where both occur are marked _mixed_; only the fork words are classified as fork claims, the rest is upstream context
  and is never a prune candidate here.
- **Classes:** **R** restates code, a type or a check (with the citation that proves it); **G** mechanically
  enforceable, not fully enforced today; **J** judgment, permission or guidance only an eval can value; **D** useful
  UX, API or file-map documentation (also restates code, but is the fastest map to it); **N** non-claim (frontmatter,
  heading, blank, code fence, command block); **X** out of scope (auth/security), recorded by range only.
- **Candidates:** the final section lists whole lines ready to test for removal because their operational facts
  are derivable from cited code or repeated elsewhere. Clause-level duplicates inside mixed lines are listed apart
  and are not whole-line candidates. Implementation existing for a topic is never by itself a reason to drop a doc.

## Preserved inputs

- `docs/pi-upstream.md` is byte-identical to upstream and is check input: `scripts/pi-upstream.ts:4,12-23` names it, reads it and
  splits its "Borrowed from Pi" section into the coupling list. Preserve it, or move it to a typed manifest, before
  any prose change.
- Frontmatter (`name`, `description`) of the two fork-only skills is parsed for skill discovery: class N, keep.

## Fork-only skills

### `.ultimate/skills/daily-fork-sync/SKILL.md` (1-32, 32 lines, 5 blank)

| ID   | Lines | Claim                                                                        | Class | Evidence                                                                                                                                                                                                                                                                                                                                               |
| ---- | ----- | ---------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| DF0  | 1-4,6 | frontmatter, heading                                                         | N     | skill discovery input                                                                                                                                                                                                                                                                                                                                  |
| DF1  | 8-9   | clean coordinator worktree on fork `main`; fetch; stop if already merged     | J     | procedure                                                                                                                                                                                                                                                                                                                                              |
| DF2  | 9-10  | build the fork-feature checklist from `git log upstream/main..main`; overlap | J     | procedure                                                                                                                                                                                                                                                                                                                                              |
| DF3  | 11-12 | merge; keep both sides working; never rebase, reset or force-push            | J     | permission; duplicates `AGENTS.md` push rules (`AGENTS.md:46-51`)                                                                                                                                                                                                                                                                                      |
| DF4  | 12    | `pnpm install` when `pnpm-lock.yaml` changed                                 | J     | procedure                                                                                                                                                                                                                                                                                                                                              |
| DF5  | 12-13 | on the Mac only `pnpm check` and focused tests                               | J     | load policy                                                                                                                                                                                                                                                                                                                                            |
| DF6  | 14    | validate the **exact tip** on Google Cloud                                   | G     | `~/.ultimate/bin/cloud-run.sh:119` prints the tested commit; nothing compares it to the local tip. History: #43995 (entries 44786, 44983, 45152) and #119483 (entry 119896) show the tested short SHA; #119483's script compared `current` to `tip` before cleanup. No recorded wrong-tip run found; coverage limited to those two sync conversations. |
| DF7  | 14-15 | coordinate before touching an existing `sync/<date>` ref                     | J     | procedure                                                                                                                                                                                                                                                                                                                                              |
| DF8  | 15    | `fork_url` is the public HTTPS clone URL                                     | R     | `~/.ultimate/bin/cloud-run.sh:11` (repo must be public; machine script, outside the repo)                                                                                                                                                                                                                                                              |
| DF9  | 17-22 | the push and cloud-run command block                                         | N     | command, not prose                                                                                                                                                                                                                                                                                                                                     |
| DF10 | 24    | check the cloud exit status                                                  | R     | `~/.ultimate/bin/cloud-run.sh:123-139` propagates the command status; VM cleanup may itself fail                                                                                                                                                                                                                                                       |
| DF11 | 24-25 | delete the temporary branch even if validation fails                         | G     | no check verifies the remote ref is gone. History: #43995 entries 44786, 44983, 45152 each end `[deleted] sync/2026-11-29`; #119483 entry 119896 ends `[deleted] sync/2026-12-04`. No recorded missed cleanup found; coverage limited to those conversations.                                                                                          |
| DF12 | 25    | a fixed merge needs a new test run before submitting                         | J     | procedure                                                                                                                                                                                                                                                                                                                                              |
| DF13 | 27    | `workspace submit`; the lander handles `main`                                | R     | workspace tool contract (`docs/worktrees.md`)                                                                                                                                                                                                                                                                                                          |
| DF14 | 27-29 | 3-5 line report with SHAs, overlaps, Mac/cloud results, cleanup, restart     | J     | report format                                                                                                                                                                                                                                                                                                                                          |
| DF15 | 30-31 | `stale-hosts.sh` compares host start time with main's last core commit       | R     | `~/.ultimate/bin/stale-hosts.sh:4,18` (machine script)                                                                                                                                                                                                                                                                                                 |
| DF16 | 31    | a health ping cannot show old code in memory                                 | J     | rationale                                                                                                                                                                                                                                                                                                                                              |
| DF17 | 32    | restart every `STALE` host one at a time, rerun until exit 0                 | J     | procedure; exit code is `stale-hosts.sh:4`                                                                                                                                                                                                                                                                                                             |

No whole-line candidate: every R claim shares its line with a J clause.

### `.ultimate/skills/verify-lander-checks/SKILL.md` (1-90, 90 lines, 23 blank)

`pnpm tla` at the baseline: `LanderChecks.cfg` holds (42 states); `CauseMemoFirst` breaks `DiagnosisKept` (121);
`SplitWrites` breaks `RecordedRunNotRepeated` (67); `SplitWritesLoseCause` breaks `DiagnosisKept` (127).

| ID   | Lines                   | Claim                                                                                       | Class | Evidence                                                                                                                                                                                                                             |
| ---- | ----------------------- | ------------------------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| VL0  | 1-4,6,16,41,51,71,79,87 | frontmatter, headings                                                                       | N     | discovery input                                                                                                                                                                                                                      |
| VL1  | 8-10                    | the property: a logged run never reruns; rerun only after a logged failure; flaky note kept | R     | invariants in `extensions/workspaces/test/model/LanderChecks.tla`; `pnpm tla` above                                                                                                                                                  |
| VL2  | 12-14                   | the harm, and the two past bugs `8985e550`, `c1685d08`                                      | R     | `LanderChecksCauseMemoFirst.cfg:2-3`, `LanderChecksSplitWrites.cfg:2`; commits exist                                                                                                                                                 |
| VL3  | 18-29                   | action-to-code table                                                                        | D     | `extensions/workspaces/lander.ts:752-757` (`runCheckWithOneDurableRerun`, `QueueEntry.checks`)                                                                                                                                       |
| VL4  | 31-34                   | flaky note from `outcome.cause`; `next` clears checks; one-time upgrade path                | R     | `lander.ts:447` (`outcomeMemoizedBeforeUpgrade`), `lander.ts:757`                                                                                                                                                                    |
| VL5  | 36-39                   | **Last checked** `601561aa`; re-read the model when the rows' code changed                  | G     | staleness is checkable from `git diff 601561aa -- lander.ts types.ts`; that diff is 107+/73- lines, and the mapped tokens it touches are only `refs` added to `checkedIntegration`. Rows not re-verified one by one: J for the rest. |
| VL6  | 43-46                   | bounds, states per config, what is left out                                                 | D     | state counts above (all under 200)                                                                                                                                                                                                   |
| VL7  | 48-49                   | not exactly-once                                                                            | D     | model semantics                                                                                                                                                                                                                      |
| VL8  | 53-55                   | `pnpm tla`                                                                                  | N     | command block                                                                                                                                                                                                                        |
| VL9  | 57,59-63                | four configs and the invariant each must break                                              | R     | each cfg's first line `\* expect: …`; `scripts/tla.ts:61-64`; `pnpm tla` output prints the same                                                                                                                                      |
| VL10 | 65-66                   | a broken variant that passes means the model is wrong; never change the expectation         | J     | guidance                                                                                                                                                                                                                             |
| VL11 | 68-69                   | Java 11+, TLC 1.7.4, cache dir, pinned sha256; the lander runs `pnpm tla`                   | R     | `scripts/tla.ts:10-22,43-50`; `.ultimate/settings.json:29`                                                                                                                                                                           |
| VL12 | 73-77                   | the real-database replay test and its command                                               | D     | `extensions/workspaces/test/e2e/workspaces-integration.test.ts:1947`                                                                                                                                                                 |
| VL13 | 81-85                   | read results with `/statechart`; replay a counterexample; suspect the model first           | J     | `/statechart` is a machine skill (`~/.ultimate/skills/statechart/SKILL.md`)                                                                                                                                                          |
| VL14 | 89-90                   | change the model with the code; move Last checked                                           | J     | procedure                                                                                                                                                                                                                            |

**Whole-line candidates:** 57, 59-63 (VL9) and 68-69 (VL11): the outcomes are printed by `pnpm tla`, historical variants are explained earlier in the
skill and encoded in the configs, and setup is in `README.md:124-125`, `scripts/tla.ts` and the lander settings.

## Shared files: fork hunks

### Root and agent definitions

| ID  | Span                         | Mixed | Fork claim                                                                                                                                            | Class | Evidence                                                                                                                                                                   |
| --- | ---------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A0  | `AGENTS.md:60` (not in diff) | -     | pin `@earendil-works/*` exactly                                                                                                                       | G     | upstream line, unchanged. `package.json:25-32`: 1.7.0 pins and one commit pin. `git log -G` for `^`/`~`/`>` ranges on these keys: none. No historical range mistake found. |
| A1  | `AGENTS.md:62`               | yes   | "focused" tests                                                                                                                                       | J     | test-selection judgment                                                                                                                                                    |
| A2  | `AGENTS.md:65`               | yes   | `pnpm test` / `pnpm test:e2e` per extension                                                                                                           | D     | `package.json` scripts                                                                                                                                                     |
| A3  | `AGENTS.md:66`               | yes   | leave `pnpm test:affected` to the lander                                                                                                              | J     | policy; the lander runs it (`.ultimate/settings.json:30`)                                                                                                                  |
| A4  | `AGENTS.md:66-67`            | yes   | it selects tests from changed files and dependencies; `--list` explains                                                                               | R     | `scripts/test.ts:221-224`                                                                                                                                                  |
| A5  | `AGENTS.md:104`              | no    | rule row: no chained container assignment                                                                                                             | R     | `lint/ultimate.ts:1236`; kept as the rule registry                                                                                                                         |
| A6  | `AGENTS.md:109`              | no    | rule row: a branch's answers reach its starter in order, once, never while busy                                                                       | R/J   | `extensions/messages/test/messages.test.ts:1737,1781,1852,1886` cover once and note-while-busy; no test found that names order: coverage limited                           |
| A7  | `AGENTS.md:110`              | no    | rule row: logged lander check never reruns, flaky note kept                                                                                           | R     | `scripts/tla.ts`, `.ultimate/settings.json:29`, `pnpm tla` above                                                                                                           |
| R1  | `README.md:124-125`          | 124   | Java 11+ for `pnpm tla`                                                                                                                               | D     | `scripts/tla.ts:43-50`; human setup text                                                                                                                                   |
| R2  | `README.md:260`              | yes   | open questions wait in the Inbox                                                                                                                      | D     | `extensions/inbox/ui.solid.tsx:14` (`Waiting`)                                                                                                                             |
| C1  | `agents/coordinator.md:12`   | yes   | on an Ultimate branch run `pnpm check` and focused tests; leave `test:affected` to the lander                                                         | J     | duplicates `AGENTS.md:61-67`                                                                                                                                               |
| D1  | `agents/dream-pass.md:14`    | yes   | `stats` counts the whole trace window                                                                                                                 | R     | `extensions/dream/server.ts:448`; `server/trace.ts:117` (200,000 rows, 7 days)                                                                                             |
| D2  | `agents/dream-pass.md:14`    | yes   | `ultimate.trace` returns the newest 100 by default, up to 1000                                                                                        | R     | `server/trace.ts:421`                                                                                                                                                      |
| D3  | `agents/dream-pass.md:14`    | yes   | often mostly background polls: pass `since`, `kinds`, `errors`                                                                                        | J     | options exist: `extensions/debug/server.ts:64-65`, `extensions/codemode/server.ts:305`                                                                                     |
| U1  | `agents/ultimate.md:60`      | yes   | set `priority` and `due`; the user manages to-dos in the Inbox; no to-dos for open questions                                                          | R/J   | fields: `extensions/todos/server.ts:70-72`; the last clause is judgment                                                                                                    |
| U2  | `agents/ultimate.md:84`      | yes   | the landing card is the notice; follow up only for omissions; automatic/manual restart; resumed work, stopped previews and direct coordinator reports | R/J   | labels: `extensions/workspaces/restart.shared.ts:7`, `extensions/workspaces/test/web/lander-log.test.solid.tsx:291`; the rest is judgment                                  |
| U3  | `agents/ultimate.md:96`      | yes   | fork deleted one sentence; no added claim                                                                                                             | N     | remaining words are upstream                                                                                                                                               |
| W1  | `agents/watcher.md:11`       | yes   | never remember a one-shot fired: `resume` re-arms                                                                                                     | R     | `extensions/automations/supervisor.ts:547`; `test/e2e/automations-scripts.test.ts:526` (a real failure)                                                                    |
| W0  | `agents/watcher.md:16,18`    | no    | blank lines                                                                                                                                           | N     |                                                                                                                                                                            |
| W2  | `agents/watcher.md:15`       | yes   | separate the check from waiting; test a firing and a non-firing sample                                                                                | J     | guidance                                                                                                                                                                   |
| W3  | `agents/watcher.md:17`       | yes   | make `run` executable and end the turn without starting it or calling `resume`; escalate setup failure with id and reason                             | R     | the setup input repeats it each time: `supervisor.ts:372`                                                                                                                  |
| W4  | `agents/watcher.md:19`       | yes   | repair via tool `resume` with id or `escalate`; ending the turn without fixing it escalates                                                           | R     | `supervisor.ts:374` (`FAILURE_LIMIT`, failure input text)                                                                                                                  |
| WK1 | `agents/worker.md:12`        | yes   | in Ultimate run `pnpm check` and focused tests; `test:affected` is the lander's; load tests only in ultimate-eval                                     | J     | duplicates `AGENTS.md:61-67,78`                                                                                                                                            |

### Docs

| ID  | Span                                 | Mixed | Fork claim                                                                                          | Class | Evidence                                                                                       |
| --- | ------------------------------------ | ----- | --------------------------------------------------------------------------------------------------- | ----- | ---------------------------------------------------------------------------------------------- |
| S1  | `docs/extensions/sdk.md:43`          | no    | `useRegionOpen(region)`                                                                             | D     | `web/src/sdk/hooks.ts:615`, exported `web/src/sdk/solid.ts:61`                                 |
| SV0 | `docs/extensions/server.md:63,64,66` | no    | heading, blanks                                                                                     | N     |                                                                                                |
| SV1 | `docs/extensions/server.md:65`       | no    | core hash (`coreOnDisk`), held reloads, one swap lock, discarded late builds, `Core update pending` | D     | `server/build.ts:107-123`; `server/extensions.ts:54,58`; `test/e2e/core-generation.test.ts:67` |
| RN1 | `docs/running.md:9`                  | yes   | restart by itself "when the `update` extension is enabled"                                          | R     | `extensions/update/server.ts:203-204` (auto restart lives in `update`)                         |
| RN2 | `docs/running.md:9`                  | yes   | a core hash change requests a swap in each Ultimate on the clone, one at a time                     | R     | duplicates `docs/extensions/server.md:65`                                                      |
| RN3 | `docs/running.md:9`                  | yes   | if a swap does not start, call `restart`                                                            | J     | recovery guidance                                                                              |

`docs/running.md:9` word diff: unchanged upstream context (holds reloads, 503, pre-swap backups in
`server/swap-backup.ts:22` and `test/swap-backup.test.ts:86`, supervisor handover) stays. The deletable fork words
are RN2's duplicate clause; RN1 and RN3 carry information not stated elsewhere on that line.

### Extension READMEs and DREAM.md

| ID  | Span                                        | Mixed | Fork claim                                                                                                                                                | Class | Evidence                                                                                                      |
| --- | ------------------------------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------- |
| AU1 | `extensions/automations/README.md:8-10`     | yes   | day-of-month or weekday; `*/1` is `*`; skipped and repeated local minutes                                                                                 | D     | `extensions/automations/schedule.ts:39-46`; `test/automations-schedule.test.ts:21-22,43,52`                   |
| AU2 | `…/automations/README.md:12-13`             | yes   | intervals repeat; delays and intervals at least 1 s                                                                                                       | D     | `schedule.ts:56,72`; `test/automations-schedule.test.ts:104`                                                  |
| AU3 | `…/automations/README.md:26-29`             | yes   | watcher tests samples without the loop; supervisor starts `run`; resume through the tool                                                                  | R     | `supervisor.ts:372`; duplicates `agents/watcher.md:15-17`                                                     |
| CT1 | `extensions/coding-tools/README.md:7`       | yes   | a missing commit log is normal; other read errors are logged and the log kept                                                                             | D     | `extensions/coding-tools/server.ts:271`; `test/e2e/commit-events.test.ts:254`                                 |
| CV1 | `extensions/conversations/README.md:59-66`  | yes   | `conclude {ids, force?}`: agent skips busy trees in `refused`, browser need not force; holds external sessions through cleanup, returns `refused`         | D     | `extensions/conversations/server.ts:169-170,222-239`; `test/conversations.test.ts:718`                        |
| DB1 | `extensions/debug/README.md:8`              | yes   | `kinds`, `errors` filters; dream's `stats` reads the whole retained trace                                                                                 | D     | `extensions/debug/server.ts:64-65,140,209`; `server/trace.ts:117`                                             |
| DR1 | `extensions/dream/DREAM.md:15-18`           | yes   | pass `kinds` to drop polls or `errors` for failures; other apparent claims only reflow upstream wording                                                   | J     | options as DB1                                                                                                |
| DR2 | `extensions/dream/DREAM.md:72-75`           | no    | never delete or replace shared `~/.ultimate/` resources without approval; name dependents first                                                           | J     | permission against data loss; not enforced in code; keep                                                      |
| IN1 | `extensions/inbox/README.md:1`              | yes   | urgency order                                                                                                                                             | D     | `extensions/inbox/items.web.ts:61-67`; `test/web/inbox.test.ts:60`                                            |
| IN2 | `…/inbox/README.md:3-4`                     | yes   | reflow plus removed "browser only" sentence; no added claim                                                                                               | N     | inbox now has `server.ts`, so the deletion is correct                                                         |
| IN3 | `…/inbox/README.md:8-18`                    | yes   | `InboxItems` shape with `heading`, `priority`, `due`; `undefined` until loaded; waits for sources                                                         | D     | `items.web.ts`, `points.web.ts`                                                                               |
| IN4 | `…/inbox/README.md:24-37`                   | yes   | badges, due/priority/age/key order, Markdown text, follow-up without steering or answering, keys in visible order                                         | D     | `list.solid.tsx:65-68,149`; `items.web.ts:61-67`                                                              |
| IN5 | `…/inbox/README.md:39-40`                   | yes   | zero state: today's settled questions open in the transcript                                                                                              | D     | `extensions/inbox/chrome.solid.tsx:36-57`                                                                     |
| IN6 | `…/inbox/README.md:43-46`                   | yes   | selection kept across reorder; fallback by age, not visual order                                                                                          | D     | `selection.solid.tsx`                                                                                         |
| IN7 | `…/inbox/README.md:53-61`                   | no    | `FollowUp` props, atomic input/receipt, destination link, status, per-item chapter draft, phone keyboard layout                                           | D     | `extensions/inbox/server.ts:25,42-43,58`; `test/follow-up.test.ts:29-47`                                      |
| IN8 | `…/inbox/README.md:71-72`                   | yes   | to-dos in the Inbox with a follow-up box; **Start** opens it                                                                                              | D     | `extensions/todos` web                                                                                        |
| X1  | `extensions/mcp/README.md:29-35`            | yes   | line 29 is unchanged upstream; **31-35 out of scope (auth)**                                                                                              | X     | not reproduced                                                                                                |
| X2  | `extensions/mcp/README.md:51`               | yes   | **fork clause out of scope (auth)**; remaining words upstream                                                                                             | X     | not reproduced                                                                                                |
| X3  | `extensions/mcp/README.md:53`               | yes   | `status`, `reconnect` upstream; **fork clause out of scope (auth)**                                                                                       | X     | not reproduced                                                                                                |
| MS1 | `extensions/messages/README.md:121,124-125` | yes   | `tell` returns `{ message, queued }`: an acceptance receipt, not proof of delivery                                                                        | D     | `extensions/messages/remote.ts:102-103`; `api.ts:80-87`                                                       |
| MS2 | `…/messages/README.md:130-132`              | yes   | Open Messages shows queued until `remoteStatus`; no answer goes back by itself                                                                            | D     | `extensions/messages/server.ts:215,234`; `test/messages.test.ts:2188-2196`                                    |
| PJ1 | `extensions/projects/README.md:5,14`        | 5     | phone **Switch project** shares links, labels this tab, reads on sidebar open, polls only unfolded/visible, hides below two and survives rail replacement | D     | `extensions/sidebar/points.web.ts:16`; `extensions/projects/web.solid.tsx:4`; `test/e2e/phone-switch.test.ts` |
| PJ2 | `…/projects/README.md:20`                   | yes   | retry reading GitHub repo until found                                                                                                                     | D     | `extensions/projects/server.ts:84-91`; `test/projects.test.ts:38-47`                                          |
| PJ3 | `…/projects/README.md:22-24`                | yes   | file map: `phone.solid.tsx`, `list.solid.tsx`, `picker.solid.tsx`                                                                                         | D     | files exist                                                                                                   |
| QU1 | `extensions/questions/README.md:67-69`      | yes   | questions listed with to-dos; **Show open questions** opens the Inbox                                                                                     | D     | UI                                                                                                            |
| RA1 | `extensions/read-aloud/README.md:37`        | yes   | cache is per summary model                                                                                                                                | R     | `extensions/read-aloud/server.ts:137-141` (model in the cache key)                                            |
| SB1 | `extensions/sidebar/README.md:11`           | no    | `sidebar.project-switch` point                                                                                                                            | D     | `extensions/sidebar/points.web.ts:16`                                                                         |
| TD1 | `extensions/todos/README.md:1-2`            | yes   | managed in the Inbox                                                                                                                                      | D     | UI                                                                                                            |
| TD2 | `…/todos/README.md:7-10`                    | yes   | `priority`, `due` fields and values                                                                                                                       | D     | `extensions/todos/server.ts:70-72`; `test/todos.test.ts:71-74`                                                |
| TD3 | `…/todos/README.md:14,16-17`                | yes   | tool signature; `update` edits fields, a done to-do is refused                                                                                            | D     | `server.ts`; `test/todos.test.ts:74`                                                                          |
| TD4 | `…/todos/README.md:21-22`                   | 22    | due status follows the host calendar; never starts a run                                                                                                  | D     | prompt-note code in `server.ts`                                                                               |
| TD5 | `…/todos/README.md:30,32-37`                | yes   | edit/done, follow-up with attachments, links without completion, both owners, header menus, reopen, receipt and reply, follow-up formats                  | D     | `test/web/inbox.test.solid.tsx:229`                                                                           |
| TD6 | `…/todos/README.md:41-45`                   | 45    | `todos.references` payload and render slot/SDK declaration; `TodosApi.add` with `priority`, `due`                                                         | D     | `extensions/todos/ui.solid.tsx:5`                                                                             |
| TD7 | `…/todos/README.md:55,57-59`                | yes   | actions: `add` priority and due; `update` omits unchanged fields, `due: null` clears, done refused                                                        | D     | `test/todos.test.ts:74`                                                                                       |
| UP1 | `extensions/update/README.md:28-29`         | no    | a core change swaps every Ultimate on the clone; an update restart joins a running swap                                                                   | R     | `extensions/update/server.ts:72-77,96-99`; first half duplicates `docs/extensions/server.md:65`               |

### Skills

| ID  | Span                                                | Mixed | Fork claim                                                                                        | Class | Evidence                                                                                                                                                                                                                                                                                      |
| --- | --------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AP1 | `.ultimate/skills/assess-outside-pr/SKILL.md:64-66` | yes   | draft without assuming the verdict; relay the PR number, choices and exact text with `message`    | J     | handoff policy. Replaced an inline call to an unavailable `pr-triage` action (`ec3b902c1`); `scripts/refs.ts` now rejects a literal extension-first `tools.action` call naming a missing repository server facet in agent or skill prose; it does not validate action names or handoff policy |
| AP2 | `…/assess-outside-pr/SKILL.md:81-82`                | yes   | report a blocking finding to `@ultimate` from this branch                                         | J     | same history                                                                                                                                                                                                                                                                                  |
| AP3 | `…/assess-outside-pr/SKILL.md:88-92`                | yes   | branch never comments; `@ultimate` acts on choices and checks existing comments with `gh pr view` | J     | permission                                                                                                                                                                                                                                                                                    |
| XP1 | `.ultimate/skills/cross-project-e2e/SKILL.md:14-15` | yes   | the queued receipt only confirms acceptance; check Open Messages                                  | R     | `extensions/messages/remote.ts:103`; duplicates MS1-MS2                                                                                                                                                                                                                                       |
| AB1 | `.ultimate/skills/ultimate-ab-check/SKILL.md:66`    | yes   | receipt is `{ message, queued }`                                                                  | R     | `remote.ts:103`                                                                                                                                                                                                                                                                               |
| HW1 | `skills/how-ultimate-works/SKILL.md:54`             | yes   | answer questions next to your to-dos                                                              | D     | UI                                                                                                                                                                                                                                                                                            |
| VU1 | `skills/verify-ui/SKILL.md:24`                      | yes   | palette button by width: `Command palette` from 1024 px, `Show commands` from 768, phone menu     | D     | `web/src/app/titlebar.solid.tsx:202-213` (`lg:hidden`), `web/src/app/header.solid.tsx:246,273`                                                                                                                                                                                                |
| VU2 | `skills/verify-ui/SKILL.md:35`                      | yes   | wait for `Prompt for conversation #2`                                                             | D     | `web/src/app/prompt-box.solid.tsx:217`; `web/src/app/composer.solid.tsx:342`                                                                                                                                                                                                                  |

## Counts

Lines (293 total, matches the 67 spans):

| Bucket                 | Lines |
| ---------------------- | ----: |
| Fork-only skill lines  |   122 |
| Shared-file span lines |   171 |
| Blank (inside spans)   |    40 |
| Out of scope (auth)    |     5 |

The out-of-scope lines are `extensions/mcp/README.md` 31, 33 and 35 (whole) plus the fork clauses of the mixed lines
51 and 53; 30, 32 and 34 are blank.

Claims (one row each above; mixed R/J rows counted once under R):

| Class                            | Fork-only skills | Shared fork hunks |   Total |
| -------------------------------- | ---------------: | ----------------: | ------: |
| R restates code or a check       |                9 |                18 |      27 |
| G enforceable, not enforced      |                3 |                 1 |       4 |
| J judgment, permission, guidance |               13 |                12 |      25 |
| D useful UX, API or map          |                4 |                34 |      38 |
| N non-claim                      |                4 |                 4 |       8 |
| X out of scope by range          |                0 |                 3 |       3 |
| **Rows**                         |           **33** |            **72** | **105** |

## Gaps (G)

1. `AGENTS.md:60` exact pins: an upstream line with no fork change. A manifest check (exact versions or commit pins
   for `@earendil-works/*`) would enforce it; history shows no range ever committed, so no regression evidence.
2. `daily-fork-sync` 14 (exact tip) and 24-25 (temporary ref cleanup): enforceable by comparing the checkout SHA
   to the local tip and checking `git ls-remote` afterwards. #43995 logged tested SHAs and branch deletions;
   #119483 also compared the tip and checked that the remote ref was absent. No miss was found in those runs.
3. `verify-lander-checks` 36-39 (Last checked): staleness could be flagged from the diff of the covered files since
   the recorded commit. Today it is a manual step.

## Prune candidates (for a later eval; step 4 applied them, see below)

Whole lines ready for the pilot to test removing:

- `.ultimate/skills/verify-lander-checks/SKILL.md:57,59-63` (VL9): config list, printed by `pnpm tla`.
- `.ultimate/skills/verify-lander-checks/SKILL.md:68-69` (VL11): tooling, stated in `scripts/tla.ts` and settings.

Eval-only alternatives, not ready for deletion at step 2 (step 4 removed UP1's first clause):

- `extensions/update/README.md:28` (UP1): first half duplicates `docs/extensions/server.md:65`; the join behaviour
  is stated only here and comes from the core restart path.
- `agents/watcher.md:17` (W3): test only the fork wording against the setup input (`supervisor.ts:372`). Do not
  remove the mixed line: it includes upstream words and explicit advice not to run or resume the script.

Clause-level duplicates inside mixed lines (not whole-line candidates):

- `AGENTS.md:66-67` A4 (`test:affected` mechanics).
- `agents/coordinator.md:12` C1 and `agents/worker.md:12` WK1: Ultimate test policy repeated from `AGENTS.md:61-67`.
- `docs/running.md:9` RN2: duplicate of `docs/extensions/server.md:65`.
- `extensions/automations/README.md:26-29` AU3 and `.ultimate/skills/cross-project-e2e/SKILL.md:14-15` XP1.

## Mixed lines kept on purpose

- `docs/running.md:9`: one 1,300-character line; only RN2 is deletable, RN1 and RN3 add information.
- `agents/ultimate.md:84`: card labels restate code, but "do not restate the card" and "call `restart` on `needs
  restart`" are behaviour rules.
- `agents/dream-pass.md:14`: trace defaults restate `server/trace.ts:421`, but the advice to filter background polls
  is the reason they are there.
- `extensions/dream/DREAM.md:72-74` (DR2): a data-loss permission; never a prune candidate.
- `AGENTS.md:104,109,110`: rule-registry rows; the table maps each rule to its enforcer, so it stays even where the
  enforcer is a lint.

## Pruned in step 4

Evidence: scored ablation `ultimate-text-2026-12-05` (ultimate-eval, 18/18 valid runs). Arm B (AGENTS.md, agent
definitions, `docs/**`, extension READMEs) won under the pre-registered rule; it dropped `.ultimate/skills/*`, and only
`verify-lander-checks` was opened at all (once in A, once in B). Screening evidence (n=3, scores at the ceiling).
Rule applied: in arm-B files, delete only whole fork lines or clauses classed R with a citation; in fork-only skills,
delete what code, a check or another file already states. Mixed lines, frontmatter and upstream text untouched.

| ID   | File                                             | Removed                                                               | Why it can go                                                                   |
| ---- | ------------------------------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| VL9  | `.ultimate/skills/verify-lander-checks/SKILL.md` | 57-63 and blank: four configs and expected invariants                 | each cfg's `\* expect:` line; `scripts/tla.ts` `expectation`; `pnpm tla` output |
| VL11 | same                                             | 68-69 and blank: Java, TLC version, cache, sha256, lander             | `scripts/tla.ts:10-22,43-50`; `README.md:124-125`; `.ultimate/settings.json:29` |
| DF3  | `.ultimate/skills/daily-fork-sync/SKILL.md`      | "Never rebase, reset or force-push" → "Never reset away a resolution" | `AGENTS.md` push rules cover rebase and force-push; the local reset stays       |
| DF10 | same                                             | "the cloud exit status" → "that it passed"                            | shorter; `cloud-run.sh` propagates the status                                   |
| DF13 | same                                             | "the lander handles `main`"                                           | workspace tool contract, `docs/worktrees.md`                                    |
| DF15 | same                                             | how `stale-hosts.sh` decides                                          | `stale-hosts.sh:1-4` header; the rationale (DF16) stays                         |
| UP1  | `extensions/update/README.md:28`                 | first clause: every Ultimate on the clone swaps by itself             | duplicates `docs/extensions/server.md:65`; the join behaviour stays             |

Totals: 11 whole lines removed from `verify-lander-checks` (8 text, 3 blank); 2 clauses removed and 2 shortened in `daily-fork-sync`
(32 → 31 lines after reflow); 1 clause from `extensions/update/README.md`. No skill deleted: `verify-lander-checks` is
named by `AGENTS.md:110`, `daily-fork-sync` is the daily upstream sync (A3).

Kept: every D, J and G row (judgment, maps, and the three gaps); rule-registry rows `AGENTS.md:104,109,110`; all mixed
lines (A4, C1, WK1, RN2, AU3, XP1, W3), which stay until upstream changes its words; `docs/pi-upstream.md` (check input).
