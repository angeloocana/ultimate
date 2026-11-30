# Spare work

What @ultimate starts when automation A22 (`~/.ultimate/bin/spare-dispatch.mjs`) sends "Spare capacity dispatch": a
subscription is on pace to end its week under 98 %. Each message is one fire. A local `.ultimate/spare-dispatch-off`
file pauses dispatches here.

## On each fire

1. Start one coordinator branch on the family the message names (`lead` or `sol`; Gemini can't run agents) for the first unchecked item
   below, and mark it `[~] #<branch>`. Never put Codex (`sol`) on security or auth work.
2. Check `uptime` first; start only under a 1-minute load of about 12.
3. Each item is one branch, sized small or assess-first as written. Landing follows AGENTS.md. Anything that changes
   behaviour the user sees ends as an assessment for the user, not a landing.
4. When the item lands or is dropped, mark it `[x]` with the sha or the reason.

## Backlog

- [x] aa3f0911 Leaner tests: cut setup in conversation summaries and both supervisor test files without dropping checks.
- [x] 96425bad Fix the one-shot restart race behind "resets a script when an update changes its ask or once".
- [x] 8264bbd6 Recheck the core hold before publishing a web bundle (#24384).
- [x] dropped: #24384's repeated core hash only affects web requests with a stale or missing bundle (0.8 ms warm p95).
- [x] 88bb999c Remove dead exports and test-only re-exports found by #27863.
- [x] e8d77f81 Remove the duplicate Vite watcher close in `test/server-fixture.ts`; `fauxServer.close()` already closes it. Small.
- [x] e8d77f81 Move the committed project automation manifest test to the fast suite; it never starts a script. Keep its create, update and retry checks. Small.
- [x] cbe16b82 Reuse `prebuiltWeb.root` for automation script tests that do not edit the source. Keep a private copy for the ledger reload test and separate homes for every fixture.
- [x] d56155ef Fix the fast test timeouts in conversation summaries, side chat and codemode from the 29 Nov sync landing (`49a4211`).
- [x] dropped: the source copy costs ~0.4 s of the crash tests' 4.8 s and 9.9 s (#46550); a minimal fixture would save under 1 s.
- [x] 061c4016 `test/extension-enablement.test.ts:489` copies the source only to discover built-in extensions; if it never edits the copy, use `prebuiltWeb.root` as `cbe16b82` did. Small.
- [x] 061c4016 `extensions/lineage/test/lineage-tally.test.ts:10,70` makes a source copy per test for a faux server that never edits it; try one shared prebuilt root. Small.
- [x] 0084ccaa Share the source copy in `test/ultimate.test.ts`. Keep a private copy for the test that edits the built-in agent and docs.
- [x] #49201 Profile the top 5 e2e files by wall time under load ~12; report setup cost against required waits before choosing more cuts. Cut claude-code's five unedited source copies (25.8 → 15–16.5 s on the Mac).
- [x] f55b6f77 `test/e2e/transcript-scroll.test.ts:229` sleeps 800 ms after each of nine conversation switches (7.2 s, plus 0.8 s at lines 102–153) to let late rows settle. Find a condition that proves the view settled (no resize or scroll for a frame pair, a measured-rows signal) and wait on it instead. Assess first: the sleep is the check's stability window.
- [x] 62d5801b `extensions/browser/test/e2e/ui-step.test.ts:325` waits the full 10 s default of `until`. Assess whether the default can be proved without the real wait (a fast unit test of where the default is applied, with the e2e case kept only for the message). Assess first.
- [x] 032c8a09 `test/e2e/outside-facet-build.test.ts:47` launches Chromium and runs a second private production build (8.7 s) only to read the legacy `web.tsx` error. Check whether the build's error card text can be read from the served page or the build notices without a browser. Small.
- [x] 7da9ee8a `extensions/instance/test/e2e/instance.test.ts` boots 12 real previews (2–2.6 s each, ~29 s); fixture setup is only ~1 s per test. Assess folding the env check (`starts a preview on the model…`) into a test that already boots a preview, without weakening either check. Assess first.
- [x] 4fc816be `extensions/coding-tools/test/e2e/background.test.ts:35` calls `fauxServer({ ultimateRoot: resolve('.') })` inside `boot()` for four tests, running four full `sourceCopy`s even though none edits `ultimateRoot`. Reuse `inject('prebuiltWeb').root` while keeping each test's own `home` and `userHome`. Small.
- [x] 4fc816be `test/extension-relink.test.ts:32,75,109,149` runs four `fauxServer({ ultimateRoot: resolve('.') })` source copies in the fast suite, though every test writes only under `home`. Share one `beforeAll` `sourceCopy` across the file (as `extensions/lineage/test/lineage-tally.test.ts` does). Small.
- [x] dropped: `test/e2e/image-attach.test.ts` sharing one server + Chromium in `beforeAll` (parallel boot, fresh context + conversation per test) only cuts warm runtime from 3.87 s to 2.36 s (1.52 s saved, under the 2 s threshold; test 2 is only 1.75 s total).
- [x] 4fc816be `test/e2e/project-actions.test.ts:62,102,145,246` runs four `fauxServer({ ultimateRoot: resolve('.') })` source copies for tests that write only to `userHome` or `projectRoot`, alongside one private `sourceCopy` at line 292 for the clone-skills test. Assess switching the first four to `inject('prebuiltWeb').root` while keeping the private copy at line 292. Assess first.
- [x] 48001977 `extensions/manager/test/manager.test.ts:48,261,289` runs seven `fauxServer({ ultimateRoot: resolve('.') })` source copies across five server tests (16.9 s in the fast suite), though every test writes only under `home` or `projectRoot`. Share one `beforeAll` `sourceCopy` across the file (as `test/extension-relink.test.ts` does) while keeping separate `home`/`projectRoot` per test. Small.
- [x] 48001977 `test/projects.test.ts:33,140,142` (4 source copies, 11.5 s) and `test/history.test.ts:10,66,109` (3 source copies, 8.3 s) run `fauxServer({ ultimateRoot: resolve('.') })` per server in the fast suite without editing `ultimateRoot`. Share one `beforeAll` `sourceCopy` per file while keeping separate `home`/`userHome`/`projectRoot` per test. Small.
- [x] 52170079 Remove dead `projectHeading` in `web/src/app/project.ts:19` (and its unused `prettyName` import) and drop internal-only `export` keywords with zero external callers across `lib/`, `server/` and `web/src/` (e.g. `server/harness.ts:74`, `server/extensions.ts:1065`, `server/http.ts:27,30`, `server/reads.ts:22`, `server/project.ts:25`, `lib/agents.ts:440`, `lib/openai.ts:9,41`, `lib/question-answers.ts:12,26`, `lib/effect.ts:10`, `web/src/app/queued.ts:29`, `web/src/app/model.ts:39`, `web/src/app/titlebar.solid.tsx:15`). Small.
- [ ] `extensions/conversations/activity.ts:38` flattens newlines before slicing `inputTitle`, so an untitled conversation started with an attached file shows raw ``Attached file: `…` (…) at `…` `` in its sidebar title. Assess stripping attachment reference lines (falling back to the file name when no message text was typed) before deriving `inputTitle`, with a regression test. Assess first.
- [x] 7ff3a8f6 `extensions/acp/test/e2e/acp.test.ts:30-35,140` calls `fauxServer({ ultimateRoot: resolve('.') })` three times (twice via `open()` and once at line 140), running three full `sourceCopy`s even though nothing edits `ultimateRoot`. Reuse `inject('prebuiltWeb').root` while keeping each test's own `projectRoot`, `home` and `userHome`. Small.
- [x] 7ff3a8f6 `test/e2e/project.test.ts:54,77` (two `sourceCopy`s), `extensions/messages/test/e2e/messages-remote.test.ts:72` and `extensions/tailscale/test/e2e/tailscale-shutdown.test.ts:13` each run `sourceCopy` even though none edits `ultimateRoot`. Switch them to `inject('prebuiltWeb').root` while keeping separate `userHome`, `home` and project temp folders. Small.
- [ ] Drop internal-only `export` keywords with zero external callers across non-contract files in `extensions/` (following `52170079`, which cleaned `lib/`, `server/` and `web/src/`): e.g. `extensions/health/store.ts:18,24-26,134,190,220`, `extensions/read-aloud/speech.web.ts:5,29,83,90,106,161`, `extensions/conversations/summary.ts:46,64,150,180`, `extensions/dream/built-ins.ts:17,20,68`, `extensions/workspaces/lander.ts:150,162`, `extensions/sounds/agents.web.ts:12,23,75`, `extensions/lineage/rewind.ts:73,106` (~65 declarations; keep contract files `api.ts`/`refs.ts`/`ui.solid.tsx` and anything tests import). Small.
- [ ] Extract the three identical copies of `async function base64(blob: Blob)` (`extensions/attachments/web.solid.tsx:5`, `extensions/video/web.solid.tsx:27`, `extensions/dictation/capture.web.ts:43`) into one shared browser helper in `lib/` (e.g. `lib/base64.web.ts`) and update callers. Small.
