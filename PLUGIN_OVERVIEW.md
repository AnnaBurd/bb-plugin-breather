## What you get

When every thread you're running is busy and you keep clicking between them anyway, Breather offers one short activity: box breathing, eye rest, a glass of water, a short walk, or one of 16 desk-safe stretches and exercises. A moving stick figure shows how to do it, with a rep counter or a timer. Most take under two minutes, and each ends with a kind word.

During a break nothing about your threads interrupts you. You can also start one any time with **Breather: Take a breather** in the command palette.

## How it decides

Breather notices quick looks at threads that have nothing new for you. It suggests a break only when the threads you're watching are expected to stay busy for a few minutes, based on how long their turns usually take. It never interrupts while you're reading a finished thread, waits 25 minutes between suggestions, backs off when you say Not now, and stops at 6 a day.

## Settings

Turn suggestions off, change how sensitive they are, set the time between them and the daily limit, choose calm or moving activities, keep to seated exercises, or count reps by hand. `bb breather status` explains why a suggestion did or didn't appear, and `bb breather snooze 60` pauses them for an hour.

## Privacy

Everything stays in bb's own storage on the machine bb runs on. Breather records thread ids, statuses and timestamps, never message content, and sends nothing anywhere. History is kept for 30 days by default; `bb breather forget --yes` deletes it.

Breather is a wellbeing helper, not medical advice. Move gently and stop if anything hurts.
