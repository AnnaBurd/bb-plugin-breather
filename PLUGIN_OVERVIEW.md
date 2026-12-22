Take a breather while your agents work.

When every thread you're running is busy and you keep clicking between them
anyway, Breather suggests a short break: box breathing, eye rest, a stretch,
or a desk exercise with a rep counter. It watches your threads during the
break and calls you back the moment one needs you.

## Status

Early preview. This version only observes how you move between threads, to
calibrate the suggestions. It doesn't nudge yet. See your own numbers with
`bb breather status` and `bb breather stats`.

## Privacy

Everything stays on your bb server. Breather records thread ids, titles,
statuses, timestamps and dwell times, never message content, and it sends
nothing anywhere. History is kept for 30 days by default, and
`bb breather forget --yes` deletes it.
