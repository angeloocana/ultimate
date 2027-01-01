Work shows one read-only plan across running projects on this machine that you can open. Filter by project to see
its rows with their original ranks. Live activity below the plan is always for this project only.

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
a priority; then oldest first (creation for plans, next check or latest input for live work); then project name and key. A time today shows as `14:05`,
another day with its date, in the browser's time zone. A next check is when something looks again, never a promise
that work resumes.

A row opens its conversation (a question or a plan row in Inbox, an automation in its dialog). Nothing here writes; to link a to-do, @ultimate runs `todo update {id, conversation}`.

## Other projects' plans

`usePlans()` (`plans.web.ts`) reads the open @ultimate to-dos of the other projects running on this machine: text, age,
priority, approval and hold, never user to-dos or conversations. It reads on mount, when the page is shown again and on
Refresh, and never polls. Only local rows can fold into live activity: other projects send no branch state.

1. The page calls `ask`. This server asks each project's `offer` for a one-time grant bound to the page's exact origin.
   It never receives a to-do.
2. The page opens `<project>/?handoff=<grant>` in a hidden sandboxed frame. That project admits or refuses the device's
   own request, as for any page (loopback, or `tailscale.allow`), and only then reads its plan.
3. The plan goes to that origin only. The page takes it from that frame with the grant's `proof`, and nowhere else.

Anything else leaves the project listed as unavailable: `no-answer` (frozen, an older version, Work off there),
`no-address` (not on the tailnet, for a page opened over it) or `not-opened` (this device was refused or could not reach
it; the browser cannot tell which). A project that is not running is not listed.

The rows are in this project's page, so its browser extensions could read them. Render them only inside `data-private`,
which the stored reload cover leaves out, and never in UI state, documents, notices or URLs. The call trace keeps
neither arguments nor results of this extension.

Otherwise it reads only the core tier (inbox, automations, sidebar, messages, conversations, workspaces); it `wants`
`projects` for the project list. Without `pause` or `instance` it shows no pause, rate-limit or preview reason.
