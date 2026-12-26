One read-only list of the project's active and pending work, priority first: the `work` surface, beside Inbox.

## Rows

One row per thing, never twice:

- **Open branch**: every branch the sidebar's In flight lists (`useOpenBranches`, not concluded and not landed
  since its latest input). Its section and reason come from live state only: an open question to the user (`Question
  for you`, `Preview awaits you` while its preview is up), the lander's queue (`Submitted to the lander`, `Landing`),
  the pause (`Paused`; a rate-limit wait with its retry time from the `RunWaitLabel` point), a running turn or
  subagent (`Working`), a failed last run, an open request to another agent (`Waits on @ultimate`), a timer subscribed
  to it (`Idle`, `Next check · <automation> · <time>`), else `Idle · No scheduled check found`.
- **To-do** (the Inbox's `todos` document): a to-do whose `conversation` names an open branch folds into that branch's row and gives it its highest
  priority (`to-do 12` chip). An open @ultimate to-do without one is a Backlog row (`No linked work`, or `#id is not
  an open branch`). Text is never parsed: `#ids` in it link nothing. User to-dos without a link stay in Inbox.
- **Question** from a conversation that is not an open branch (@ultimate, a remote project): Awaiting approval,
  opening it in Inbox.
- **Automation** with a next fire that wakes no open branch: Scheduled, `Next run · <time>`.

Sections: Awaiting approval, Blocked, Running, Scheduled, Backlog. Within one: high, normal, low, then rows without
a priority; then the time that matters (next check, else latest input); then key. A time today shows as `14:05`,
another day with its date, in the browser's time zone. A next check is when something looks again, never a promise
that work resumes.

A row opens its conversation (a question or a to-do without an open branch in Inbox, an automation in its dialog). Nothing here writes; to link a to-do, @ultimate runs `todo update {id, conversation}`.

It reads only the core tier (inbox, automations, sidebar, messages, conversations, workspaces), so it declares no
`requires` or `wants`. Without `pause` or `instance` it shows no pause, rate-limit or preview reason.
