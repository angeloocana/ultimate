This is Ultimate's own repository, and this setup is the one it is built with: Ultimate plans, delegates, checks its
work, and changes its own code while you talk to it. It self-hosts on the `main` branch from this checkout, so each
landing on `main` reloads or restarts the instance you are talking to.

## What it adds

This setup enables `showme` and adds how the repository is landed and reviewed:

- `settings.json`: assigns previews to the `fast` family and installs dependencies for each worktree. The lander runs
  `pnpm check`, then `pnpm test:affected`, and pushes to `origin`. `hold-heavy.sh` holds the Mac-wide landing marker
  during checks so other projects' `heavy.sh` scripts start no new heavy job while they run.
- `agents/{ultimate,coordinator,worker,designer,reviewer}.md`: overlays add repository rules and list only the skills
  each role needs. Any skill is still available through `/skill:<name>`.
- `agents/reviewer-*.md`: independent correctness, simplicity and architecture reviews. The `reviewer` overlay starts
  the team in parallel and returns one verdict. When reviewing alone it can use the advisory `diff_scan` tool.
- `extensions/diff-scan/` + `review-rules.json`: the advisory read-only `diff_scan` tool over a review range.
- `skills/`: landing smoke checks, old-database checks in a sandbox, A/B runs through ultimate-eval, previews, provider checks and tracing where a file
  came from.

## How to work with it

See [the work model](../README.md#how-work-is-organised-ultimate-and-its-branches) for coordination and
[Surfaces](../README.md#surfaces) for apps beside the conversation. Configuration is on the Settings surface.

## How it runs

See [reload layers](../AGENTS.md#layers-and-how-they-reload), [running the server](../docs/running.md) and
[durability](../docs/durability.md) before changing the running system.

## Read more

`README.md` to start, `AGENTS.md` for the reload layers and the rules, `extensions/README.md` to write extensions.
