// The words on the suggestion: one clear, personal sentence built from the
// user's own numbers. Pure, so every variant is easy to test.

export type InvitationFacts = {
  /** Skims and peeks in the last 10 minutes. */
  checks: number;
  runningCount: number;
  /** Predicted time until a thread needs the user. */
  untilMs: number;
  /** Since the last break or long time away; null if there has never been a break. */
  sinceBreakMs: number | null;
};

const MIN = 60_000;
/** A stretch this long without a break leads the message. */
export const LONG_STRETCH_MS = 90 * MIN;

/** "40 min", "1 h", "2 h 10 min" (rounded to 10 minutes past an hour). */
export function stretchText(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MIN));
  if (minutes < 60) return `${minutes} min`;
  const rounded = Math.round(minutes / 10) * 10;
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** The one sentence the suggestion leads with. */
export function invitationText(facts: InvitationFacts): string {
  if (facts.sinceBreakMs !== null && facts.sinceBreakMs >= LONG_STRETCH_MS) {
    return `You've been at it for ${stretchText(facts.sinceBreakMs)} without a break.`;
  }
  if (facts.checks >= 2) return `You've checked on your threads ${facts.checks} times in 10 minutes.`;
  return facts.runningCount === 1 ? "Your thread is busy, so you're free." : "Your threads are busy, so you're free.";
}

// ---- the end of a break ---------------------------------------------------------

export type Closing = { title: string; line: string };

/**
 * Kind words for the end of a break: you did well, resting is part of the
 * work, it's okay not to watch every thread. No claims about the threads
 * themselves (something may have finished meanwhile).
 */
export const CLOSINGS: readonly Closing[] = [
  { title: "That was time well spent.", line: "Stepping away is part of doing good work." },
  { title: "Good call taking that break.", line: "Rested minds make better decisions." },
  { title: "You did that for yourself.", line: "It's okay to pause. The work will be there." },
  { title: "You're doing great.", line: "Juggling many threads is a lot. A pause helps." },
  { title: "That counts.", line: "Every short break adds up." },
  { title: "Well done.", line: "Waiting is hard. You used it well." },
  { title: "Nice and steady.", line: "Go back in at your own pace." },
  { title: "Look at you, looking after yourself.", line: "You don't have to watch every thread." },
  { title: "Small break, real difference.", line: "Your focus will thank you." },
  { title: "Breathe out. You've got this.", line: "Back to it whenever you're ready." },
  { title: "Good work, truly.", line: "Being kind to yourself is part of the job." },
  { title: "Everything else can wait.", line: "And let the world burn." },
];

/** A random closing, never the one shown last time. */
export function pickClosing(lastIndex: number | null, random: () => number = Math.random): number {
  const choices = CLOSINGS.map((_, i) => i).filter((i) => i !== lastIndex);
  return choices[Math.floor(random() * choices.length)] ?? 0;
}
