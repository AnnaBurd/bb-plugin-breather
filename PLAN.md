# Plan: "Breather", a bb plugin that suggests a break instead of thread-looping

Status: research / planning. No code yet. Working name: `breather` (alternatives: `step-away`, `agent-break`).

## 1. Problem

When several agent threads are running, it's tempting to keep cycling through them to "check on" them, even though none of them needs you yet. This polling:

- produces nothing, because the agents aren't waiting on you,
- leaves attention residue that makes the real return to a thread slower (Leroy 2009; Mark et al. 2008 on the cost of resuming interrupted work),
- works like a variable-reward loop: you open the thread hoping it's done.

The moments when every thread is busy are often the best time for a 2–5 minute microbreak. A 2022 meta-analysis (Albulescu et al., PLOS ONE) found microbreaks under 10 minutes reliably raise vigour and lower fatigue.

**The value is the promise "I'll call you back."** People keep looping because they're afraid of missing the moment a thread finishes. The plugin watches the threads during the break and ends it the moment one needs you, including on your phone.

## 2. Existing options (checked with `bb plugin search`)

- **Floating Timer**: a manual pomodoro/focus timer. It doesn't watch agents or context switches.
- **Switchboard / Agent Board**: show which threads need attention. They make looping easier, not less frequent.
- Nothing on the marketplace does switch-aware break nudging. No overlap.

## 3. What the SDK lets us observe (bb 0.52.0)

| Need | API | Notes |
|---|---|---|
| Which thread the user is looking at | `useBbContext().threadId` (frontend, current route) | Route-level |
| Split panes and focused pane | `useSidebarSplitLayout()` → `{ panes: [{ threadId, isFocused }] }` | Use this to detect switches when panes are split |
| Live status of every thread | `experimental_useSidebarThreads()` → `status`, `runtimeStatus`, `hasPendingInteraction`, `isUnread`, `queuedWork`, `indicator` | Realtime; no polling needed |
| App-wide always-mounted React host | `app.slots.experimental_appOverlay({ id, component })` | Mounted once per window; can call the sidebar hooks above; renders our floating card |
| Turn start/end, needs-input, failure (server) | `bb.events.on("thread.active" / "thread.idle" / "thread.failed" / "interaction.pending" / "experimental_thread.settled" / "experimental_thread.read")` | Used to time turns and to know when someone needs the user |
| Persist metrics | `bb.storage.database()` (SQLite) + `bb.storage.migrate` | Local only |
| Frontend ↔ server | `useRpc` + `bb.realtime.publish` / `useRealtime` | Server tells every window "break ended, thread X needs you" |
| Phone or desktop callback during the break | `bb.sdk.plugins.callRpc({ pluginId: "push-notifications", method: "notifications.send", input: { title, body, threadId } })` | Optional dependency; degrade gracefully if it's absent or disabled |
| In-app toast | `import { toast } from "sonner"` (shimmed to bb's toaster) | For lightweight nudges |
| Settings UI | manifest settings + `settingsSection` | |
| Stats page | `navPanel` (own rail destination) or `homepageSection` | |
| CLI | `bb breather status / stats / snooze` | Via backend CLI registration |
| Periodic work | `bb.background.schedule` (cron) | Daily summary, data pruning |

Known limits:
- `experimental_appOverlay`, `useSidebarThreads` and `useSidebarSplitLayout` are experimental and can change between bb releases. Pin and re-check with `bb plugin types`.
- Content scripts deliberately get no route or thread snapshot, so switch detection has to live in a React slot (the app overlay). We shouldn't install global navigation observers.
- Each window or tab runs its own frontend instance. The server has to aggregate them and dedupe nudges.
- We only see what happens inside bb. If you switch to an IDE and do real work, that's invisible to us, and that's fine: we only react to looping inside bb.

## 4. Core concepts and definitions

**Switch**: the focused thread id changes (route or focused pane). Moving to home, a plugin panel or settings counts as "away from a thread," not as a switch target. Phase 0 showed that real looping happens at about 1 s per view, so **fast click-throughs are not filtered out**. A view shorter than 1.5 s is a **skim**, which is the strongest loop signal there is (see §12).

**Peek** (the unproductive switch): a switch to a thread that has nothing for you, which means either
- running (`status` busy, no pending interaction), or
- idle and already read, with no pending interaction and no failed queued work,

and that is
- left again within N seconds (default 30), and
- not acted on (no turn started there while focused, no interaction answered).

Phase 0 showed that most looping visits go to **idle, already-read** threads (14 of 19 in the test burst), not running ones. So "re-checking a finished thread" counts as a peek too.

**Productive switch**: a switch followed by an action, for example `thread.active` firing for the focused thread (the user sent something) or a pending interaction being resolved.

**Loop score**: an exponentially decaying count of peeks (half-life about 5 minutes). Peeks that ping-pong between the same 2–3 threads get extra weight.

**Watched set**: threads the user has interacted with in the last X minutes (default 60) that aren't archived. Background or automation threads the user never looks at are excluded, either by `originKind`/`originPluginId` or because the user never focused them.

**Quiet window**: a moment when every thread in the watched set is either
- running with no pending interaction, or
- idle and already read (nothing waiting),

and the predicted time until the next thread needs the user is at least T (default 3 minutes).

**Predicted time**: for each running thread, take the median past turn duration (per thread, falling back to per provider and model, then a global default) and subtract the elapsed time of the current turn. The quiet window is the minimum across running threads. Turn durations come from server-side `thread.active` → `settled` pairs stored in SQLite. With no data yet, use a conservative default (assume 2 minutes) and only nudge on a strong loop score.

## 5. Nudge rule (MVP)

Show a nudge when **all** of these hold:
1. loop score ≥ threshold (default: about 4 peeks in 5 minutes),
2. a quiet window is active with predicted time ≥ T,
3. the user is present: the window is visible and there was input in the last 60 seconds,
4. the cooldown has passed (default 25 minutes since the last nudge, 10 minutes since the last dismissal),
5. it's not quiet hours, and today's nudge cap hasn't been reached (default 6),
6. no break is already running.

Back-off: if the user dismisses 3 nudges in a row, double the cooldown for the rest of the day. Accepting a break resets it.

The server owns the decision. Each frontend reports switch events through `useRpc` in small batches, and the server merges windows, computes the score and the quiet window, and publishes `nudge` over realtime to the window that's active right now. This keeps each nudge to one window and gives a single source of truth.

## 6. UX

**Nudge card** (app overlay, bottom corner, never modal, never blocking):
> All 4 threads are busy. Next one likely needs you in ~6 min.
> You've checked in 7 times in 5 minutes. Want a 3-minute breather?
> [Start break] [Not now] [Snooze 1h]

Tone: gentle and factual, never guilt. No streaks to lose, no red numbers.

**Break mode**:
- Pick, or rotate automatically, a short activity: box breathing (4-4-4-4, animated), the 20-20-20 eye rule, neck and shoulder stretch, stand and walk, drink water. Each has a timer and 1–3 lines of instruction.
- A calm full-window or corner timer. Optionally dim the sidebar so it's less tempting to click.
- **Callback**: when any watched thread asks a question, finishes, or fails, the break ends with "Thread X needs you" and a jump link (`useBbNavigate().toThread`). If enabled, a push notification goes out too, so the user can walk away from the desk.
- Ending early is always one click.

### 6a. Desk exercises with counts (optional "Move" activities)

These sit alongside the calm activities above (breathing, eyes, stretch, walk, water). They're on by default in the **Mixed** style and can be turned off with `activityStyle: calm`.

**Exercise card (in break mode):**
```
 Desk push-ups                              Set 1 of 2
 ┌──────────────────────────────┐
 │            7 / 10            │   ← big rep count, ring fills per rep
 │      ▲ push … ▼ lower        │   ← tempo cue, pulses with the pace
 └──────────────────────────────┘
 Hands on the desk edge, shoulder-width. Body straight, chest to the desk.
 [ Tap / Space = rep done ]  [ Auto-pace ● ]  [ Swap exercise ]  [ Skip ]
```
- **Two counting modes:**
  - **Auto-pace** (the default) counts reps on a tempo (for example 2 s up, 2 s down), with a visual pulse and an optional soft tick sound (off by default, since it's an office).
  - **Manual**: press Space or tap after each rep.
- **Holds** (stretches) show a countdown ("Hold 20 s, left side"), then switch sides automatically.
- **Per-side exercises** show "Left 4/10 → Right".
- **Sets** include a short rest ring ("Rest 15 s") between them.
- **Swap** offers a different exercise that fits the same time. **Skip** never asks why.
- On finish: "Nice, 10 push-ups, 2 sets" and back to the timer or callback. No score, no streak.
- `prefers-reduced-motion` turns off the pulse animations and keeps only the number.

**Exercise catalog (MVP, about 16 items).** Desk-safe, no floor work, no equipment, quiet. Built in as static data.

| Exercise | Posture | Dose | Area |
|---|---|---|---|
| Chin tucks | seated | 10 × 3 s hold | neck |
| Shoulder rolls | seated | 10 back + 10 forward | shoulders |
| Shoulder-blade squeeze | seated | 10 × 3 s hold | upper back |
| Upper-trap stretch | seated | 20 s / side | neck |
| Seated spinal twist | seated | 5 breaths / side | back |
| Seated cat-cow | seated | 8 slow reps | back |
| Wrist flexor + extensor stretch | seated | 20 s each, both hands | wrists |
| Fist-to-spread fingers | seated | 10 reps | hands |
| Seated leg extensions | seated | 10 / leg | legs |
| Ankle circles | seated | 10 each way / foot | ankles |
| Sit-to-stand (chair squats) | standing | 2 × 10 | legs |
| Desk push-ups | standing | 2 × 10 | chest/arms |
| Calf raises | standing | 15–20 | calves |
| Standing hip-flexor stretch | standing | 20 s / side | hips |
| Standing back extension | standing | 5 slow reps | lower back |
| March in place | standing | 60 s | circulation |

Each entry is typed data:
```ts
type Activity = {
  id: string; title: string;
  kind: "breathing" | "eyes" | "stretch" | "exercise" | "walk" | "hydrate";
  posture: "seated" | "standing" | "any";
  area: "neck" | "shoulders" | "upper-back" | "lower-back" | "wrists" | "hands" | "hips" | "legs" | "full";
  mode: "reps" | "hold" | "timed";
  sets: number; reps?: number; perSide?: boolean;
  tempoSec?: { up: number; down: number }; holdSec?: number; restSec?: number;
  estSeconds: number;            // computed, used to fit the break length
  instructions: string[];        // 1–3 short lines
  caution?: string;              // e.g. "Stop if you feel pain or tingling."
};
```

**Picking and rotation (the "break builder"):**
- Fill the break length with a mini routine, for example 3 min = one exercise and one calm item (breathing or eyes), or 5 min = two exercises from different body areas and box breathing.
- Don't repeat anything from the last 3 breaks, and rotate body areas (neck → legs → wrists …) so a day of breaks covers the whole body.
- Lean toward movement after a long sit (no break taken for 90+ minutes) and toward calm when the loop score is very high (agitated checking).
- Respect `posture`: with "seated only" (open-plan office, for example), standing items are never chosen.
- The user can star favorites (picked more often) and hide items (never picked).
- Starting a break by hand (`bb breather break`, or the button) lets the user choose: **Calm**, **Move**, or **Surprise me**.

**Safety copy**: one line on the first exercise and in settings: "Move gently and stop if anything hurts. This isn't medical advice." Every exercise is low-intensity, with no jumping or floor work.

**Later**: simple original SVG pose illustrations per exercise; a user-defined custom exercise (name, reps, tempo); the option to count reps by camera is explicitly **out of scope** (privacy).

**Stats** (navPanel or homepage section, opt-in):
- switches per hour, peeks against productive switches, longest focused stretch, breaks taken, total "agent time you didn't have to watch",
- a weekly trend line. Descriptive and private; no scoring.

**CLI**: `bb breather status` (loop score, quiet window, cooldown), `bb breather stats [--day|--week] [--json]`, `bb breather snooze <minutes>`, `bb breather break` to start one manually.

## 7. Settings (manifest)

- `enabled` (bool), `sensitivity` (low / normal / high, which maps to the loop threshold and peek dwell time)
- `minQuietMinutes` (default 3), `cooldownMinutes` (25), `dailyCap` (6)
- `breakLengthMinutes` (3)
- `activityStyle` (calm / move / **mixed**), `posture` (seated only / **seated + standing**)
- `countingMode` (**auto-pace** / manual), `tickSound` (bool, default off)
- favorites and hidden exercises (stored in kv, edited from the settings section)
- `quietHours` (e.g. `22:00-08:00`), `workdaysOnly` (bool)
- `pushCallback` (bool; needs the push-notifications plugin)
- `excludeAutomationThreads` (bool, default true)
- `retainDays` (default 30) for raw events

## 8. Architecture

```
bb-plugin-breather/
  package.json            manifest: bb.server, bb.app, settings, CLI
  src/server/
    index.ts              factory: events, rpc, realtime, schedules, CLI
    db.ts                 migrations: switches, turns, nudges, breaks
    turns.ts              thread.active/settled → turn durations, predictor
    attention.ts          interaction.pending/idle/failed → "needs user" set
    loop.ts               switch ingestion, peek classification, loop score
    nudge.ts              decision rule, cooldown/back-off, dedupe
    callback.ts           break-end on attention + push-notifications RPC
    cli.ts                status / stats / snooze / break
  src/app/
    index.tsx             definePluginApp: appOverlay, navPanel, settingsSection
    SwitchTracker.tsx     useBbContext + useSidebarSplitLayout + visibility/input → rpc batches
    NudgeCard.tsx
    BreakMode.tsx         activities, timer, callback banner
    ExerciseCard.tsx      rep counter, tempo pulse, holds, sides, sets/rest
  src/shared/
    activities.ts         typed catalog (static data)
    routine.ts            break builder: fit time, rotation, area balance (pure, unit-tested)
    StatsPanel.tsx
  skills/breather/SKILL.md  command and settings docs (required by contract rules)
  test/                   unit tests for loop.ts, nudge.ts, turns.ts (pure functions)
```

Data model (SQLite):
- `switches(ts, window_id, from_thread, to_thread, dwell_ms, kind: peek|productive|neutral)`
- `turns(thread_id, provider_id, model, started_at, ended_at, outcome)`
- `nudges(ts, outcome: accepted|dismissed|snoozed|ignored, loop_score, quiet_pred_s)`
- `breaks(id, started_at, ended_at, style, ended_by: timer|user|callback)`
- `break_items(break_id, activity_id, reps_done, sets_done, completed: bool, swapped: bool)`, which feeds rotation (no repeats, area balance)

Every listener, timer, schedule and realtime subscription is disposed on reload. The overlay removes its window listeners (visibilitychange, pointer and keydown activity pings, throttled) in its effect cleanup.

## 9. Privacy and safety

- Everything stays in local `bb.storage`. No network calls except the optional local push-notifications RPC.
- We store only thread ids, timestamps and dwell times, never message content.
- `bb plugin remove` deletes everything (handled by bb). Add a "Clear history" button too.
- This is a wellbeing helper, not a medical tool. The copy says so in a single line in settings.

## 10. Phases

**Phase 0: spike (≈half a day). Answers the open questions in §11.**
- Scaffold with `bb plugin new breather`.
- Add an app overlay that logs `useBbContext().threadId`, `useSidebarSplitLayout()` and the sidebar thread status on every change. Check behaviour across split panes, a second window and a hidden tab.
- Add server listeners that log thread.active/idle/settled timings.

**Phase 1: observe only (MVP-0)**
- Switch tracking, peek classification, turn-duration store, `bb breather status/stats`.
- No nudges yet. Run it for a few days of real use to calibrate the thresholds.

**Phase 2: nudge and break (MVP)**
- Decision rule, nudge card, break mode with the calm activities, the desk exercise catalog with rep counter (auto-pace and manual), the break builder, the callback that ends the break when a thread needs the user, and settings.

**Phase 3: polish**
- Push-notification callback, stats panel, weekly trend, quiet hours, back-off tuning, marketplace listing (`bb plugin publish --check`).

**Later ideas**
- Only nudge when a long batch is predicted (for example 3+ threads all running for 10+ minutes) and offer a longer walk.
- Learn the user's own thresholds from accepted and dismissed nudges.
- An agent tool so an agent can say "this will take ~15 min" and feed the predictor a better estimate.

## 11. Open questions and risks

1. Does `useBbContext()` inside `experimental_appOverlay` follow the **focused pane** or the primary route? **Answered in run 2 (§12): yes, but about 300 ms late.** Derive the focused thread from `useSidebarSplitLayout()` when there is a split, and from `useBbContext()` otherwise.
2. Mobile and remote clients: track there too, or desktop and web only? A phone check-in is arguably the worst kind of loop.
3. How accurate is the turn-duration predictor in practice? Turn lengths vary a lot. Start with the median, track the error, and maybe switch to p25 to stay conservative (never promise a quiet window that doesn't exist).
4. Experimental API churn: three of the core hooks are `experimental_`. Pin the SDK version and add a smoke test.
5. Annoyance risk: a wellbeing tool that nags makes things worse. That's why Phase 1 only observes, and why the defaults are a daily cap and back-off.
6. Should "peek" also count sidebar hovering or scrolling without opening a thread? Probably not for the MVP.

## 12. Phase 0 findings

### Run 1 (2026-12-22, one desktop window, no split)

About 5 minutes. 4 threads in 3 projects; one other thread ran the whole time. 55 observations.

**Confirmed**
- **Switch detection works** from `experimental_appOverlay` with `useBbContext()`. Every thread change arrived as a `focus` row with the target's live status (`status`, `indicator`, `pendingInteraction`, `unread`). Home and plugin panels show up as `routeThread=null` or `pluginPanel=<id>`.
- **A real loop is easy to see.** 18 switches in 26 s across the same 4 threads, about 1 s per view, with no input on any of them. 5 visits went to the running thread and 14 to idle, already-read threads.
- **Productive switches are easy to see.** Typing in the focused thread (`keydown`) was followed about 8 s later by server `thread.read` and `thread.active` for that same thread.
- **Turn timing works.** `thread.active` → `thread.settled` gave `turnMs=33547`.
- **Frontend and server agree.** The frontend `threads` summary changed within about 50 ms of each server lifecycle event.
- **Presence**:
  - minimising gives `visibility=hidden`,
  - another app in front gives `visible` with `hasFocus=false`.

  So "user is present" means visible and focused, with input in the last 60 s.

**Dwell times** (ms, 24 switches): 657 672 814 863 957 973 976 1016 1030 1098 1220 1258 1345 1377 1458 1528 2083 2172 3401 4686 8139 21668 22632 105390. 16 of 24 are under 1.5 s.

**Design changes that follow**
1. Don't debounce at 750 ms. That would have dropped 2 of the loop switches. Count sub-1.5 s views as skims and give them extra weight in the loop score.
2. A peek includes idle, already-read threads, not just running ones (§4 updated).
3. **The server must survive its own reload.** After the reinstall, the open window kept its overlay mounted with the same window id and never sent a new `mount` row. A plugin reload clears server memory, but the frontend doesn't remount. Phase 1: the server answers `probe_report` with `needsSnapshot: true` when it doesn't know the window, and the frontend then re-sends its focus and thread snapshot. Durable data goes to SQLite.

**Still open after run 1**: Q1 (split panes), a second window or browser tab, and the phone app.

### Run 2 (2026-12-22, one desktop window, two-pane split)

Opened a second thread in a split, then clicked back and forth between the panes.

**Q1 answered**: `useBbContext().threadId` **does follow the focused pane**, but it trails `useSidebarSplitLayout()` by about 300 ms (measured 289–491 ms, 9 samples). Every pane click therefore produced two `focus` rows: the split layout changed first, then the route caught up. Closing the split produced a brief route flip-flop (about 100 ms).

**Pane hops**: 8 real hops in about 17 s, each 850–1150 ms after the first. That's the same rhythm as the sidebar loop in run 1.

Unread finished threads show up as `unread=true indicator=unread-success` on arrival. A visit like that is a "something new for you" visit and must not count as a peek.

**Design changes that follow**
1. **One derived focused thread id**: `split ? split.panes.find(p => p.isFocused)?.threadId : context.threadId`, settled with a 250 ms debounce to absorb the route lag and the flip-flop when a split closes. Switches are counted on that id only. The 250 ms stays well under the shortest real dwell we've seen (about 650 ms).
2. **Pane hops count, with a lower weight** (proposed 0.5× a sidebar switch). Both threads are already on screen, so a hop is cheaper than navigating, but rapid hopping is still checking.
3. **New signal: "staring."** With a split, the user can watch agents stream without clicking at all. When the window is visible and focused, every visible pane is busy, and there has been no input for 2+ minutes, that's also a good moment for a breather. Phase 2 candidate, behind the same quiet-window rule.
4. Arriving on an unread finished thread (or one with a pending interaction) is a **productive** visit, never a peek.

**Still open**: a second window or browser tab, and the phone app. Both can wait. Each window already reports under its own id, and the server will aggregate.
