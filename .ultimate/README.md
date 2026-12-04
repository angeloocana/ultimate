This is Ultimate's own repository, and this setup is the one it is built with: Ultimate plans, delegates, checks its
work, and changes its own code while you talk to it.

## What it adds

The [built-ins that run by default](../docs/settings.md) are already on. This setup adds how the repository is landed
and reviewed:

- `settings.json`: each worktree isolate installs its dependencies. The lander runs `pnpm check`, `pnpm tla` and
  `pnpm test:affected` (the tests the landing reaches, whole suites when a shared layer changed), then pushes to `origin`.
  Each check runs under `hold-heavy.sh`, which holds the Mac-wide landing marker (`~/.ultimate/heavy/landing`) so
  other projects' `heavy.sh` starts no new heavy job while it runs.
- `agents/{worker,designer,coordinator}.md`: project overlays list only the skills these roles need in their system
  prompts. Any skill is still available through `/skill:<name>`.
- `agents/reviewer-*.md`: the review team (correctness, simplicity, architecture), each on its own model; the shipped
  `reviewer` starts them in parallel and returns one merged verdict.

To adopt parts of this setup in another project, ask its @ultimate for a tour (the `adopt-ultimate-setup` skill);
onboarding offers it too.

## How to work with it

See [the work model](../README.md#how-work-is-organised-a-forest-of-conversation-trees) for coordination and
[Surfaces](../README.md#surfaces) for apps beside the conversation.

## How it runs

See [reload layers](../AGENTS.md#layers-and-how-they-reload), [running the server](../docs/running.md) and
[durability](../docs/durability.md) before changing the running system.

## Read more

`README.md` to start, `AGENTS.md` for the reload layers and the rules, `extensions/README.md` to write extensions.
