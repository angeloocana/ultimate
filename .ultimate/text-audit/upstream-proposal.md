# Draft: show agents only the skills they open

Not posted. Per CONTRIBUTING.md: issues are not reviewed, so this would go up as a reference pull request, one idea,
after checking `gh pr list --repo HazAT/ultimate` for the same idea, with no expectation of a merge. Agent names stay
in backticks.

---

**Title:** Feature: leave rarely used skills out of the system prompt

## What we measured

We tested whether the agent-facing Markdown pulls its weight: three text arms on the same coding tasks, all on GPT-6.2
Sol.

- **A (all text):** every `*.md` as shipped.
- **B (domain only):** `AGENTS.md`, agent definitions, `docs/**` and extension READMEs; skills removed.
- **C (minimal):** agent definitions plus a short replacement `AGENTS.md`.

Method: 2 tasks × 3 arms × 3 replicas = 18 runs, arm order rotated per replica. An Opus judge scored blinded runs
(random ids, arm key held back) with a frozen rubric, plus automated checks with critical items. The decision rule was
fixed before the runs: the larger arm survives only if it leads by ≥ 2/10 or the smaller arm fails a critical check it
passes. A leak audit forbade the upstream fix's commit, title, conversation ids and diagnostic text in every arm, and
recorded which files each run was given, advertised and opened.

## Results

**Ultimate repo** (tasks: an ambiguous recipe-list feature; a TLC launch fix). 18/18 valid, no leak breaches. Mean of
the per-task medians, out of 10 (single runs ranged 4–10):

| Arm | Mean | Critical failures                                              |
| --- | ---: | -------------------------------------------------------------- |
| A   |  9.5 | none                                                           |
| B   |  9.5 | none                                                           |
| C   |  9.5 | one TLC run failed two critical checks (false green, scored 4) |

Winner: **B**. C was vetoed; A did not clear the margin over B.

**Another user's site repo** (tasks: redirects; a content change). 18/18 valid. Medians: redirects A 10, B 10, C 3;
content 10/10/10. Winner: **A**. B tied on score, but one B replica failed a primary redirect check and no A replica
did.

**Replication on the Ultimate repo, Claude Opus 5.5 as contestant, GPT-6.2 Sol as judge** (same arms, tasks and rule).
18/18 valid. Mean of the per-task medians: A 7.5, B 9.0, C 9.5. Winner: **A**, only through the critical veto (B failed
one recipe check that A passed); A had the lowest scores and failed the recipe multi-pick and clear checks in all
three runs. Opus opened only `README.md`, in any arm.

**Verdict:** the vetoes land on different arms in the two batches and points never reach the 2/10 margin. These runs do
not support pruning text; the question is unresolved at n = 3.

## Never opened

On the Ultimate repo, these were advertised to all 6 arm-A runs and opened in none: `archive`, `how-ultimate-works`,
`integrate-ultimate`, `adopt-ultimate-setup`, `solid-ui`, `ui-preview-round`, `write-extension`, `pi-harness`. Also
never opened in any arm: `docs/running.md`, `docs/settings.md`, `docs/extensions/core-tier.md`. Opened: `verify-ui`
(3 of 6), `docs/worktrees.md` (6), `docs/subagents.md` (3), `README.md` (4).

## Suggestion

Take the skills that only start from an event or another skill out of the advertised list:
`how-ultimate-works` (started by onboarding) and `adopt-ultimate-setup` (started from `how-ultimate-works`). Mark them
`disable-model-invocation: true` and have their callers send the skill body, as `/skill:name` already does, instead
of naming the skill. Keep `integrate-ultimate` and `archive` listed: `agents/ultimate.md` and the setup cards send agents
to `integrate-ultimate` mid-task, and `archive` starts from a user request. `solid-ui`, `write-extension` and `pi-harness`
were simply not relevant to these tasks.

## Caveats

- n = 3 per cell, and scores sit at the ceiling (9–10), so this is screening evidence, not proof.
- Two tasks only; neither touched Ultimate's own UI, extensions or onboarding, where the unopened skills apply.
- Arm B removed skill files; it did not test hiding a skill's description from the prompt (`pi-harness` stayed
  advertised in B).
- The second repo points the other way: full text won there on a critical check.
- "Opened" means a path matched a read, shell or codemode argument, not that it was read in full.
