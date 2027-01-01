---
name: daily-fork-sync
description: Sync upstream/durable into the fork's main branch, preserve fork features, and validate the merge on Google Cloud. Use for the daily upstream sync or a manual catch-up.
---

# Daily fork sync

1. In a clean coordinator worktree based on fork `main`, run `git fetch upstream refs/heads/durable:refs/remotes/upstream/durable`.
   Stop and report if the fetch fails or `git merge-base HEAD upstream/durable` finds no common history. Never fall
   back to upstream's `main`: that branch is for Pi Roam. Stop if `git merge-base --is-ancestor upstream/durable HEAD`
   succeeds. Otherwise, build the fork-feature checklist from `git log upstream/durable..HEAD --no-merges --oneline`.
   Check which features overlap upstream's changes, even where Git merges without a conflict.
2. Run `git merge upstream/durable`; resolve conflicts so both upstream and fork features still work. Never reset
   away a resolution. Run `pnpm install` if `pnpm-lock.yaml` changed. On the Mac, run only `pnpm check` and focused
   tests for the overlapping areas.
3. Validate the exact tip on Google Cloud. If today's `sync/<date>` ref already exists on `origin`, coordinate
   before touching it. Set `fork_url` to the fork's public HTTPS clone URL, then run:

   ```bash
   ref="sync/$(date +%F)"
   git push origin "HEAD:refs/heads/$ref" &&
     CLOUD_RUN_SETUP='apt-get -qq install -y ffmpeg' ~/.ultimate/bin/cloud-run.sh "$fork_url" "$ref" \
       'pnpm install && pnpm test && pnpm exec playwright-core install --with-deps chromium && pnpm test:e2e'
   ```

   Check that it passed and tested your tip. Delete the temporary branch you pushed with `git push origin --delete "$ref"`
   even if validation fails. If you fix the merge, test the new tip before submitting.

4. Once checks pass, use `workspace submit`. Report in 3–5 lines: upstream and submitted SHAs, where upstream
   overlapped fork features and what you verified, Mac/cloud results and cleanup, and whether the landing needs a
   restart.
5. After the landing (and after any restart), run `~/.ultimate/bin/stale-hosts.sh`: a health ping cannot show that a
   host still runs old code in memory. Restart every `STALE` host, one at a time, and run it again until it exits 0.
