---
name: breather
description: Read the Breather plugin's view of the user's thread-checking habits (loop score, watched threads, quiet window, daily stats) with `bb breather`. Use when the user asks how often they switch threads, whether now is a good time for a break, or for their focus stats.
---

# Breather

Breather watches how the user moves between bb threads and records each
*visit* (one continuous look at one thread while the bb window is in front).
It stores thread ids, titles, statuses and timestamps, never message content.
Phase 1 only observes. It does not suggest breaks yet.

## Commands

```sh
bb breather status [--json]                  # now: loop score, watched threads, quiet window
bb breather stats [--day | --week] [--json]  # today (default) or the last 7 days
bb breather visits [--limit <n>] [--json]    # most recent visits, oldest first (default 30, max 500)
bb breather forget --yes                     # delete all recorded visits and turns
```

## Reading the output

Visit classes:

- `skim`: arrived on a thread with nothing for the user (running, or finished
  and already read) and left in under 1.5 s.
- `peek`: the same, but left within 30 s without acting.
- `productive`: the user sent a message or answered while there.
- `attention`: the thread needed the user on arrival (question, approval,
  error, or unread result).
- `dwell`: stayed 30 s or more without acting (reading, thinking).
- `unknown`: the arrival state or duration was not measurable.

Ways of arriving (`via`): `navigate` (sidebar, link, keyboard), `pane`
(focus moved to a thread already open in a split), `return` (came back to
the bb window), `resume` (the view the window was already on when Breather
started; not a user action).

- **Loop score**: skims and peeks with a 5-minute half-life. Skims weigh 1.5,
  peeks 1, pane hops half. Around 4 or more means the user is cycling through
  threads.
- **Quiet window**: every thread the user visited in the last hour is either
  running with nothing to answer, or finished and read. Its length is the
  soonest predicted finish, based on the median of past turn lengths (the
  thread's own, then the provider's, then all, then a 2-minute default).

## Guidance

- Report what the numbers say plainly. Don't moralise about the user's habits.
- `forget` deletes history permanently. Run it only when the user asks.
- The setting `retainDays` (default 30) controls how long history is kept:
  `bb plugin config breather set retainDays <n>`.
