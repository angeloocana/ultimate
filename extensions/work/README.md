See the project's approved plan and live activity in Work, beside Inbox. The list is read-only.

## Rows

One row per thing, never twice:

- **Open branch**: every branch the sidebar's In flight lists (`useOpenBranches`, not concluded and not landed
  since its latest input). Its section and reason come from live state only: an open question to the user (`Question
  for you`, `Preview awaits you` while its preview is up), the lander's queue (`Submitted to the lander`, `Landing`),
  the pause (`Paused`; a rate-limit wait with its retry time from the `RunWaitLabel` point), a running turn or
  subagent (`Working`), a failed last run, an open request to another agent (`Waits on @ultimate`), a timer subscribed
  to it (`Idle`, `Next check · <automation> · <time>`), else `Idle · No scheduled check found`.
- **Plan** (open @ultimate to-dos in the Inbox): **Next** shows approved outcomes and their decision references, **On hold** shows what clears each wait, even without approval, and **Ideas and unapproved** starts folded. Priority and text never grant approval. A link to an idle, scheduled or closed branch doesn't mean work started. A stale link is labelled.
- **Linked work**: held items always stay in the plan. Other approved outcomes fold into the linked branch while it is running, blocked or awaiting approval. Other to-dos with an open branch give its row their highest priority and a `to-do 12` chip. User to-dos without an open branch stay in Inbox.
- **Question** from a conversation that is not an open branch (@ultimate, a remote project): Awaiting approval,
  opening it in Inbox.
- **Automation** with a next fire that wakes no open branch: Scheduled, `Next run · <time>`.

After the plan: Awaiting approval, Blocked, Running, Scheduled, Idle. Within each section: high, normal, low, then rows without
a priority; then oldest first (creation for plans, next check or latest input for live work); then key. A time today shows as `14:05`,
another day with its date, in the browser's time zone. A next check is when something looks again, never a promise
that work resumes.

A row opens its conversation (a question or a plan row in Inbox, an automation in its dialog). Nothing here writes; to link a to-do, @ultimate runs `todo update {id, conversation}`.

It reads only the core tier (inbox, automations, sidebar, messages, conversations, workspaces), so it declares no
`requires` or `wants`. Without `pause` or `instance` it shows no pause, rate-limit or preview reason.
