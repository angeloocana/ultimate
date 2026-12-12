# v2 automation switch inventory

The v2 dry run (#139854) found 37 enabled automations that v2 removes across seven projects. This excludes the 606 already disabled. Nothing below takes effect until the switch.

| Project        | v1 ID                | Name                                                                                 | Replacement                                  |
| -------------- | -------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------- |
| anajulia       | A1                   | Dream before compaction                                                              | Dropped — v2 compaction reminder             |
| anajulia       | A2                   | Dream after a pause                                                                  | Dropped — v2 compaction reminder             |
| angelo         | A1                   | Dream before compaction                                                              | Dropped — v2 compaction reminder             |
| angelo         | A2                   | Dream after a pause                                                                  | Dropped — v2 compaction reminder             |
| angeloocana    | A1                   | Dream before compaction                                                              | Dropped — v2 compaction reminder             |
| angeloocana    | A2                   | Dream after a pause                                                                  | Dropped — v2 compaction reminder             |
| buildingbody   | A1                   | Dream before compaction                                                              | Dropped — v2 compaction reminder             |
| buildingbody   | A2                   | Dream after a pause                                                                  | Dropped — v2 compaction reminder             |
| buildingbody   | A4                   | track2.fit: reels for the week after (Saturday)                                      | v2 schedule                                  |
| buildingbody   | A6                   | Clip batches: new exercise animations, continuously, no AI                           | Launchd runner                               |
| buildingbody   | problem-alert        | Problem alert: daily check of the apps' problem counts                               | Launchd runner                               |
| buildingbody   | social-replies       | Social replies: new comments on Instagram and YouTube, twice a day                   | Launchd runner                               |
| buildingbody   | social-stats         | Social stats: Sunday numbers for every reel                                          | Launchd runner                               |
| buildingbody   | checkout-sync        | Checkout sync: keep ~/dev/buildingbody on origin/main after every landing            | Launchd runner                               |
| buildingbody   | deploy-watch         | Deploy watch: track2.fit serves main after every landing                             | Launchd runner                               |
| buildingbody   | A18                  | Weekly motion reference-frame comparison (Swift vs reference)                        | Launchd runner                               |
| buildingbody   | clip-review          | Clip review: weekly 👍/👎 gallery of the night clips                                 | Launchd runner                               |
| buildingbody   | social-post          | Social post: one approved Instagram reel a day, alternating EN and PT                | Launchd runner                               |
| buildingbody   | subscription-balance | Subscription balance: nudge the account that most needs work when it sits idle       | Launchd runner                               |
| buildingbody   | machine-daily        | Heavy jobs: yesterday's report                                                       | Launchd runner                               |
| buildingbody   | machine-overload     | Mac overload alert                                                                   | Launchd runner                               |
| buildingbody   | ux-nightly           | UX nightly: one audit of main on every device, the baseline branches compare against | Launchd runner                               |
| buildingbody   | social-outreach      | Instagram outreach: morning drafts and approved comments and follows                 | Launchd runner                               |
| buildingbody   | perf-weekly          | Performance weekly: F-063 host probes of main for Mac Admin                          | Launchd runner                               |
| buildingbody   | A982                 | #891866 landed: reinstall review server                                              | Retire — completed prompt-only landing watch |
| jump-over-jump | A1                   | Dream before compaction                                                              | Dropped — v2 compaction reminder             |
| jump-over-jump | A2                   | Dream after a pause                                                                  | Dropped — v2 compaction reminder             |
| ultimate       | A1                   | Dream before compaction                                                              | Dropped — v2 compaction reminder             |
| ultimate       | A2                   | Dream after a pause                                                                  | Dropped — v2 compaction reminder             |
| ultimate       | A15                  | Weekly Mac and Projects SSD space                                                    | v2 schedule                                  |
| ultimate       | A21                  | Nightly local Mac backup                                                             | Launchd runner                               |
| ultimate       | A22                  | Dispatch spare subscription capacity                                                 | Launchd runner                               |
| ultimate       | A24                  | Stall watch across projects                                                          | Launchd runner                               |
| ultimate       | A27                  | Disk clean (nightly + under 80 GB, load < 40)                                        | Launchd runner                               |
| ultimate       | A33                  | Weekly ultimate-eval model comparison                                                | v2 schedule                                  |
| ultimate-eval  | A1                   | Dream before compaction                                                              | Dropped — v2 compaction reminder             |
| ultimate-eval  | A2                   | Dream after a pause                                                                  | Dropped — v2 compaction reminder             |

## Switch handoff

- On the Mac, read `~/.ultimate/launchd-staging/README.md` before applying any staged definitions or loading jobs. Never run the same scripts under both supervisors.
- Dream needs no job or manual schedule. Its replacement is the built-in v2 compaction reminder.
- Buildingbody A18’s old subscriber #50 is its standing @ultimate. Social stats also had a v1 prompt. Its runner message asks @ultimate to start one isolated lineage branch; v2 has no HTTP action to start that branch directly.
- Buildingbody confirmed checkout sync and deploy watch stay on the runner. They also cover pushes outside Ultimate and have periodic work that a landing event cannot replace.
- Buildingbody approved retiring A982; v2 drops it without a replacement.

## Buildingbody records v2 keeps

These aren't part of the 37 drops. They have no script or prompt run, and v2 supports their existing triggers.

| v1 ID | Name                                                             | Switch action                                |
| ----- | ---------------------------------------------------------------- | -------------------------------------------- |
| A23   | Weekly Friday release train                                      | Keep enabled; Fri 09:00 Toronto              |
| A26   | Weekly model scoreboard                                          | Keep enabled; Sun 10:00 Toronto              |
| A590  | Lane check: keep 5 product branches working                      | Keep its 30-minute schedule and on/off state |
| A331  | Rebase audit follow-up after product landing                     | Retire                                       |
| A333  | Summary merge SHA for the release and UX sweep                   | Retire                                       |
| A335  | Release 1.10: UX sweep landed                                    | Retire                                       |
| A631  | Wake when the scheduler fix lands                                | Retire                                       |
| A806  | Deletes-with-Undo landed: start Undo parity branch (to-do 121)   | Retire                                       |
| A840  | PR #810 lands; start rest and received-batch fixes               | Retire                                       |
| A863  | Desk key landed: verify signed rows, list re-approvals (#840886) | Retire                                       |
| A965  | Rerun PR #858 CI after the self-hosted runner lands              | Retire                                       |
| A966  | Rerun PR #860 CI after the self-hosted runner lands (#877857)    | Retire                                       |
| A974  | CI runner landed: re-run #854/#855 builds (#882986)              | Retire                                       |
| A1085 | Paired-link race fix landed: re-run sharing checks               | Retire                                       |
| A1099 | Released landing watcher for Clean Deadlift PR #899              | Retire                                       |
