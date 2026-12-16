Pause new work on this Ultimate, or let a rate-limited model wait while everything else keeps running.

## Manual Pause and Play

Pause holds Pi Durable’s scheduler. A running tool call or model response finishes its current phase, nothing new starts, and inputs queue. Stop still works. Play releases only the manual hold; it does not force a rate-limited model to send. Manual Pause survives restart and never plays by itself. Each surviving run gets one note when Play ends the pause.

## Rate limits

A retryable 429 starts a cooldown in the same commit that records the response. Only sends on that provider wait. A fresh subscription reading can narrow the cooldown to a model family. Where an applicable window reports a limit or at least 99% used, work retries one minute after its reset. Otherwise the delay starts at 30 minutes and doubles up to four hours (or the configured base, if longer). **Retry automatically** and the base delay are in the Pause popover. Auth, billing and hard quota errors keep their existing handling.

The request sleeps inside its existing generation or compaction. Its input, completed tools, and native retry budget stay with it. The deadline survives restart. One request checks capacity at a time; after a success, other waiting requests are let through gradually. The original run settles its input and delivery normally. A parent waiting on a child can still be steered or stopped; unrelated work is not held. Stop cancels a sleeping request, and deliberately selecting a different model wakes it to check the new model. No provider or model is selected automatically.

The amber card links to where the limit first hit. **Try again** wakes one waiting request in that scope, not the host or other scopes. Only affected composers show the wait. Optional keep-warm pings and automatic summaries skip a known cooling model. Manual Pause still holds background tasks and outside timers can check `PauseApi.paused()`.

On first open after upgrading, an old automatic rate-limit pause becomes a scoped cooldown. If the user also pressed Pause, the manual hold remains.
