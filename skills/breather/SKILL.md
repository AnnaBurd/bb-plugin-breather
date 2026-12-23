---
name: breather
description: Read the Breather plugin's view of the user's thread-checking habits (loop score, watched threads, quiet window, daily stats, breaks) with `bb breather`, start a break, or snooze suggestions. Use when the user asks how often they switch threads, whether now is a good time for a break, for their focus stats, or to pause or take a break.
---

# Breather

Breather watches how the user moves between bb threads and records each
*visit* (one continuous look at one thread while the bb window is in front).
When the user keeps checking threads that are all busy, it suggests a short
desk break in the bb window. It stores thread ids, statuses and timestamps,
never message content.

## Commands

```sh
bb breather status [--json]                  # now: loop score, watched threads, quiet window, suggestion decision
bb breather stats [--day | --week] [--json]  # today (default) or the last 7 days, including suggestions and breaks
bb breather visits [--limit <n>] [--json]    # most recent visits, oldest first (default 30, max 500)
bb breather break [--calm | --move]          # start a break now in the bb window in front
bb breather snooze <minutes> | off           # pause suggestions (1..1440 minutes), or resume
bb breather forget --yes                     # delete all recorded history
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
  peeks 1, pane hops half. The default threshold is 4 (sensitivity Low 6,
  High 2.5).
- **Quiet window**: no watched thread (visited in the last hour, or on screen)
  needs the user, and at least one is running. Its length is the soonest
  predicted finish, from the median of past turn lengths.
- **Suggestion line**: `status` ends with whether a suggestion would show
  now, and if not, the first reason (snoozed, cooldown, daily limit, not at
  the window, reading a finished thread, not looping, no quiet window, quiet
  window too short).

## Guidance

- Report what the numbers say plainly. Don't moralise about the user's habits.
- Start a break only when the user asks for one.
- `forget` deletes history permanently. Run it only when the user asks.
- Settings live in `bb plugin config breather` (for example
  `bb plugin config breather set dailyCap 3`).
