# Breather design

How Breather decides when to suggest a break, what it records, and why. The
user-facing summary is in the [README](../README.md).

## The problem

With several agent threads running, it's tempting to keep cycling through
them to "check on" them, even though none of them needs you yet. That
polling produces nothing, because the agents aren't waiting on you. It
leaves attention residue that makes the real return to a thread slower, and
it works like a variable-reward loop: you open the thread hoping it's done.

The moments when every thread is busy are a good time for a microbreak
instead. A 2022 meta-analysis (Albulescu et al., PLOS ONE) found that breaks
under 10 minutes reliably raise vigour and lower fatigue.

Breather notices the loop, waits for a moment when the threads are busy,
and offers one short activity. During the break nothing about the threads
interrupts you: the break matters more than the next status change.

## What it observes

| Signal | Source |
|---|---|
| The thread on screen | `useSidebarSplitLayout()` (focused pane) when split, else `useBbContext().threadId`, in an app overlay |
| Live status of every thread | `experimental_useSidebarThreads()` |
| Whether you're at the window | `document.visibilityState`, `document.hasFocus()`, and a throttled input ping |
| Turn start and end | server events `thread.active` and `experimental_thread.settled` |

Each window's overlay batches its observations to the server over RPC every
2 seconds. The server merges windows, so a suggestion goes to one window
only. It only sees what happens inside bb.

## Visits

A **visit** is the time one thread is on screen. The focused thread is
settled with a 250 ms debounce, because the route lags the split layout by
about 300 ms. A visit is classified when it ends:

| Class | Meaning |
|---|---|
| attention | The thread had something for you on arrival: a question, an error, or an unread result. |
| productive | You acted there: a turn started within 60 s of your input. |
| skim | Nothing for you, gone in under 1.5 s. The strongest loop signal. |
| peek | Nothing for you, gone in under 30 s, no action. |
| dwell | Nothing for you, but you stayed 30 s or more (reading, thinking). |
| unknown | Not enough information (for example the thread list hadn't arrived). |

"Nothing for you" includes running threads and idle threads you've already
read. Re-checking a finished thread is the most common loop (see Findings).

## Loop score

An exponentially decaying sum over the last 30 minutes, with a 5-minute
half-life. A skim adds 1.5, a peek adds 1. A hop to a thread already
visible in a split counts half; the view a window opens on counts zero.
About four peeks in a few minutes lands near the default threshold.

| Sensitivity | Threshold |
|---|---|
| Low | 6 |
| Normal | 4 |
| High | 2.5 |

## Quiet window

The **watched set** is every thread you visited in the last hour, plus the
threads on screen. A quiet window is open when no watched thread needs you
and at least one is running.

For each running thread, Breather predicts the time left in its turn from
past turn durations: the thread's own median (3+ samples), else the
provider's (5+), else all turns (5+), else 2 minutes. When a turn has
already run past the median, the estimate is the median of past turns that
ran even longer, or half the time already elapsed. The quiet window lasts
until the soonest predicted finish.

## When Breather suggests a break

All of these must hold, checked in this order:

1. Suggestions are on, no break is running, and no suggestion is on screen.
2. Not snoozed, today's cap (default 6) not reached.
3. The cooldown has passed: 25 minutes since the last suggestion and 10
   since the last "Not now", both doubled after three dismissals in a row.
4. You're at the window, with input in the last minute.
5. The thread on screen is not a finished thread you're reading. Breather
   never interrupts reading.
6. The loop score reaches the threshold.
7. A quiet window is open for at least the minimum quiet time (default 3
   minutes).

`bb breather status` shows the first condition that blocks.

The suggestion previews the activity the break would play and leads with
one personal sentence (a long stretch without a break, or the number of
check-ins). If you open a finished thread while it's on its way or on
screen, the window takes it back; a taken-back suggestion doesn't count
toward the cooldown or the cap. An unanswered suggestion disappears after
2 minutes.

A stretch without a break starts at the last break, or when you came back
from a pause, whichever is later. A pause is 10 minutes or more with bb in
front and no clicks, keys or scrolling (you left the PC), or 30 minutes or
more away from bb (shorter gaps may be work in another app). Nights don't
count. After 10 idle minutes the visit is closed at your last input, so idle
time is left out of the time stats too.

## Breaks

A break is one activity, picked at random with weights:

- activities from the last three breaks are 20 times less likely,
- body areas from the last three breaks are less likely,
- the break style setting limits the pool (mixed, move, or calm), and
  "seated only" removes standing exercises,
- after 90 minutes without a break it leans toward exercise; when the loop
  score is twice the threshold it leans toward breathing and eye rest.

The catalog has 22 activities: box breathing, three eye exercises, water,
a short walk, and 16 desk-safe exercises and stretches with no floor work
and no equipment. Each has 1 to 3 instruction lines and a stick-figure
illustration drawn from two poses (start and end) that the player blends in
time with the rep tempo.

The player shows one large figure, a count or timer with its cue, one
instruction line at a time, and only Pause (plus "Rep done" when counting by
hand). Reps count on a tempo by default. Holds, sides, sets and rests are
timed. With reduced motion the figure switches between poses instead of
moving. The end screen shows one of a set of supportive messages.

Breaks start instantly in the window: the window picks the activity and the
server records the break in the background.

## Data and privacy

Everything is stored in the plugin's local SQLite database through
`bb.storage`. Nothing is sent anywhere.

| Table | Contents |
|---|---|
| visits | thread id, window id, start, end, how you arrived, the thread's state on arrival, class, whether it ended because you left the PC |
| turns | thread id, provider id, start, end, outcome |
| nudges | when shown, loop score, quiet estimate, outcome |
| breaks, break_items | when, which activity, completed or not, reps |

Thread titles are held in memory for `bb breather status`, never written to
the database. No message content is read. History older than the retention
setting (default 30 days) is deleted daily; `bb breather forget --yes`
deletes all of it.

## Code layout

```
server.ts            backend entry: events, RPC, schedule, CLI
app.tsx              frontend entry: two app overlays and palette commands
src/core/            pure logic, unit-tested
  types.ts           shared types
  classify.ts        arrival state and visit classes
  visits.ts          VisitTracker: windows, focus, presence, visits
  loop.ts            loop score
  predict.ts         turn-length prediction
  quiet.ts           quiet window
  report.ts          status and stats
  nudge.ts           the suggestion rule
  activities.ts      the activity catalog and step plans
  routine.ts         picking an activity
  figures.ts         stick-figure poses and blending
  copy.ts            the suggestion sentence and closing messages
src/server/          SQLite store, coach, settings, CLI
src/shared/          RPC contract and wire schemas (zod)
src/app/             Tracker overlay, suggestion, break player, figure
test/                node:test suites for core and server
```

## Findings that shaped the design

A probe overlay logged every focus change, thread status and server event
during real use (bb 0.52.0, December 2026).

- **Real loops are fast.** One burst had 18 switches in 26 seconds across
  four threads, about one second per view, with no input. 16 of 24 dwell
  times were under 1.5 seconds. So there is no debounce beyond 250 ms, and
  sub-1.5-second views count extra (skims).
- **Most loop visits go to finished threads already read** (14 of 19), not
  running ones. Re-checking a finished thread counts as checking.
- **Acting is visible.** Typing in a thread is followed by `thread.read` and
  `thread.active` for that thread a few seconds later.
- **Split panes.** `useBbContext().threadId` follows the focused pane but
  trails `useSidebarSplitLayout()` by 290 to 490 ms, so the focused thread
  comes from the split layout when there is one.
- **Pane hops have the same rhythm as sidebar loops** (about one second
  each), so they count, at half weight.
- **Presence.** Minimising gives `visibility=hidden`; another app in front
  gives `visible` with `hasFocus()` false.
- **Reloads.** A plugin reload restarts the server but keeps the overlay
  mounted, and the new server instance starts before the old one disposes.
  The server asks unknown windows for a fresh snapshot, and open rows are
  measured or closed carefully at load.

## Ideas not built

- Count "staring" (watching agents stream in a split with no input) as a
  loop signal.
- Quiet hours and workdays only.
- Favorite and hidden activities (the picker supports them; there is no UI).
- A stats panel with a weekly trend.
- Let an agent say "this will take about 15 minutes" to improve the
  prediction.
