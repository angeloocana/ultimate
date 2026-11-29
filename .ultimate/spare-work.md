# Spare work

What @ultimate starts when automation A22 (`~/.ultimate/bin/spare-dispatch.mjs`) sends "Spare capacity dispatch": a
subscription is on pace to end its week under 98 %. Each message is one fire. A local `.ultimate/spare-dispatch-off`
file pauses dispatches here.

## On each fire

1. Start one coordinator branch on the family the message names (`lead`, `sol`, `neon`) for the first unchecked item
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
- [ ] Reuse `prebuiltWeb.root` for automation script tests that do not edit the source. Keep a private copy for the ledger reload test and separate homes for every fixture. Assess first.
- [ ] Flaky tests from the 29 Nov sync landing (`49a4211`), each failed once in the lander and passed on rerun: `extensions/conversations/test/conversations-summary.test.ts`, `extensions/side-chat/test/side-chat.test.ts`, and `extensions/codemode/test/codemode.test.ts` > "reserves trust and secret writes for the UI while allowing normal actions". These are fast tests, so a flake means a real ordering bug: find and fix each, or delete a test that proves nothing. Small.
- [ ] Check whether the two supervisor crash tests can use minimal source fixtures instead of copying the full repo. Keep the crash, recovery and request checks. Assess first.
