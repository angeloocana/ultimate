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
- [ ] Remove dead exports and test-only re-exports found by #27863 (unused exports, two test-only re-exports). Small.
