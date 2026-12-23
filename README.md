# Breather

A [bb](https://getbb.app) plugin that notices when you keep clicking through
agent threads that don't need you yet, and offers a one-minute desk break
while they work.

<p align="center">
  <img src="docs/images/suggestion-panel.png" width="32%" alt="The suggestion: one sentence about your checking, a preview of the activity, Start or Not now">
  <img src="docs/images/break-panel.png" width="32%" alt="A break in progress: a stick figure showing the movement, a timer, one instruction line, Pause">
  <img src="docs/images/done-panel.png" width="32%" alt="The end of a break: a check mark, a kind word, Back to work">
</p>

## What it does

**A suggestion, at the right moment.** When you've been checking threads
that have nothing new for you, and the threads you're watching are expected
to stay busy for a few minutes, Breather shows a small invitation in the
middle of the window: one sentence about your own habit ("You've checked on
your threads 6 times in 10 minutes."), a preview of the activity, and Start
or Not now.

It never interrupts while you're reading a finished thread, and it backs off
after you say Not now.

**One short activity.** Box breathing, three kinds of eye rest, a glass of
water, a short walk, or one of 16 desk-safe stretches and exercises (no
floor work, no equipment). A moving stick figure shows the movement, with a
rep counter on a tempo or a timer. During a break nothing about your threads
interrupts you. It ends with a kind word.

You can also start a break any time: **Breather: Take a breather** in the
command palette (Ctrl/Cmd+K).

## Install

From the bb marketplace (Settings → Plugins), or:

```sh
bb plugin install git:github.com/AnnaBurd/bb-plugin-breather
```

Requires bb 0.52 or later.

## Settings

Settings → Plugins → Breather, or `bb plugin config breather`.

| Setting | Default | What it does |
|---|---|---|
| Suggest breaks | on | Turn suggestions off; manual breaks still work. |
| Sensitivity | Normal | How much checking it takes (Low, Normal, High). |
| Minimum quiet time | 3 min | Only suggest when no thread should need you for this long. |
| Minutes between suggestions | 25 | Doubled after three dismissals in a row. |
| Most suggestions per day | 6 | |
| Break style | Mixed | Mixed, Move (exercises and stretches) or Calm (breathing, eyes, water, a walk). |
| Exercises | Seated and standing | Or seated only. |
| Rep counting | Auto-pace | Or count by hand (Rep done button or Space). |
| Keep history for | 30 days | Older history is deleted daily. |

## Commands

```sh
bb breather status [--json]                  # loop score, quiet window, why a suggestion would or wouldn't show
bb breather stats [--day | --week] [--json]  # checking, focus and breaks for today or the last 7 days
bb breather visits [--limit <n>] [--json]    # the most recent thread visits
bb breather break [--calm | --move]          # start a break in the bb window now
bb breather snooze <minutes> | off           # pause suggestions
bb breather forget --yes                     # delete all recorded history
```

Agents in bb learn these from the bundled skill (`skills/breather`), so you
can also ask an agent "how often did I check threads today?".

## Privacy

Everything stays in bb's own storage on the machine bb runs on. Breather
records thread ids, statuses and timestamps, never message content, and
sends nothing anywhere. Thread titles are shown in `bb breather status` but
never written to disk.

Breather is a wellbeing helper, not medical advice. Move gently and stop if
anything hurts.

## How it decides

[docs/DESIGN.md](docs/DESIGN.md) covers the visit classes, the loop score,
the quiet-window prediction, the exact suggestion rule, and the measurements
that shaped them.

## Development

```sh
npm install
npm test             # node --test, TypeScript run natively (Node 22.18+)
npm run typecheck
npm run build        # bb plugin build
bb plugin install .  # install from this checkout
bb plugin dev        # rebuild and reload on save
```

`src/core/` is pure logic with unit tests; `src/server/` holds the SQLite
store, the coach and the CLI; `src/app/` holds the overlays. `components/ui/`
and `lib/` are vendored bb UI components.

## License

[MIT](LICENSE)
