// Break activities: calm items and desk-safe exercises (docs/DESIGN.md, Breaks).
// Static data plus `planSteps`, which expands an activity into the timed
// steps the break player runs. No floor work, no equipment, quiet.

export type ActivityKind = "breathing" | "eyes" | "stretch" | "exercise" | "walk" | "hydrate";
export type Posture = "seated" | "standing" | "any";
export type Area =
  | "neck"
  | "shoulders"
  | "upper-back"
  | "lower-back"
  | "wrists"
  | "hands"
  | "hips"
  | "legs"
  | "eyes"
  | "full";

type Base = {
  id: string;
  title: string;
  kind: ActivityKind;
  posture: Posture;
  area: Area;
  /** 1–3 short lines. */
  instructions: string[];
  caution?: string;
};

export type Activity = Base &
  (
    | {
        mode: "reps";
        sets: number;
        reps: number;
        perSide?: boolean;
        /** Seconds per phase and the cue shown during it. */
        tempo: { up: number; down: number; upCue: string; downCue: string };
        restSec?: number;
      }
    | { mode: "hold"; sets: number; holdSec: number; perSide?: boolean; restSec?: number }
    | { mode: "timed"; durationSec: number }
    | { mode: "breath"; cycles: number; pattern: readonly BreathPhase[] }
  );

export type BreathPhase = { cue: "Breathe in" | "Hold" | "Breathe out"; sec: number };

const BOX: readonly BreathPhase[] = [
  { cue: "Breathe in", sec: 4 },
  { cue: "Hold", sec: 4 },
  { cue: "Breathe out", sec: 4 },
  { cue: "Hold", sec: 4 },
];

const SLOW = { up: 2, down: 2 };

export const ACTIVITIES: readonly Activity[] = [
  // ---- calm ----------------------------------------------------------------
  {
    id: "box-breathing",
    title: "Box breathing",
    kind: "breathing",
    posture: "any",
    area: "full",
    mode: "breath",
    cycles: 4,
    pattern: BOX,
    instructions: ["Sit tall, shoulders soft.", "Follow the square: in, hold, out, hold. Four seconds each."],
  },
  {
    id: "eyes-20-20-20",
    title: "Look far away",
    kind: "eyes",
    posture: "any",
    area: "eyes",
    mode: "timed",
    durationSec: 20,
    instructions: ["Look at something at least 6 m (20 ft) away.", "Let your eyes relax and blink slowly."],
  },
  {
    id: "eyes-near-far",
    title: "Near-far focus",
    kind: "eyes",
    posture: "any",
    area: "eyes",
    mode: "reps",
    sets: 1,
    reps: 10,
    tempo: { up: 2, down: 2, upCue: "Focus on your thumb", downCue: "Focus far away" },
    instructions: ["Hold your thumb about 25 cm from your face.", "Switch focus between your thumb and something far away."],
  },
  {
    id: "eyes-palming",
    title: "Palming",
    kind: "eyes",
    posture: "seated",
    area: "eyes",
    mode: "timed",
    durationSec: 30,
    instructions: ["Rub your palms warm, then cup them over closed eyes.", "No pressure on the eyes. Breathe slowly."],
  },
  {
    id: "drink-water",
    title: "Drink some water",
    kind: "hydrate",
    posture: "any",
    area: "full",
    mode: "timed",
    durationSec: 45,
    instructions: ["Get a glass of water and drink it slowly, away from the screen."],
  },
  {
    id: "walk",
    title: "Short walk",
    kind: "walk",
    posture: "standing",
    area: "full",
    mode: "timed",
    durationSec: 120,
    instructions: ["Stand up and walk around: another room, a window, the stairs.", "Leave the screen behind. The threads can wait."],
  },
  // ---- seated mobility and stretches --------------------------------------
  {
    id: "chin-tucks",
    title: "Chin tucks",
    kind: "stretch",
    posture: "seated",
    area: "neck",
    mode: "reps",
    sets: 1,
    reps: 10,
    tempo: { up: 3, down: 1, upCue: "Tuck and hold", downCue: "Release" },
    instructions: ["Sit tall and look straight ahead.", "Glide your chin straight back (a double chin), hold, release."],
  },
  {
    id: "shoulder-rolls",
    title: "Shoulder rolls",
    kind: "stretch",
    posture: "seated",
    area: "shoulders",
    mode: "reps",
    sets: 2,
    reps: 10,
    tempo: { up: 1, down: 1, upCue: "Up and back", downCue: "Down" },
    restSec: 5,
    instructions: ["Roll both shoulders up, back and down in a big circle.", "First set backwards, second set forwards."],
  },
  {
    id: "scapular-squeeze",
    title: "Shoulder-blade squeeze",
    kind: "exercise",
    posture: "seated",
    area: "upper-back",
    mode: "reps",
    sets: 1,
    reps: 10,
    tempo: { up: 3, down: 1, upCue: "Squeeze and hold", downCue: "Release" },
    instructions: ["Sit tall, arms relaxed.", "Pull your shoulder blades together and down, hold, release."],
  },
  {
    id: "upper-trap-stretch",
    title: "Neck side stretch",
    kind: "stretch",
    posture: "seated",
    area: "neck",
    mode: "hold",
    sets: 1,
    holdSec: 20,
    perSide: true,
    instructions: ["Tilt your ear toward your shoulder.", "Rest the same-side hand on your head; no pulling."],
    caution: "Gentle stretch only. Stop if you feel tingling.",
  },
  {
    id: "seated-twist",
    title: "Seated twist",
    kind: "stretch",
    posture: "seated",
    area: "upper-back",
    mode: "hold",
    sets: 1,
    holdSec: 20,
    perSide: true,
    instructions: ["Sit tall, feet flat.", "Turn your chest to one side, hand on the chair back. Breathe slowly."],
  },
  {
    id: "seated-cat-cow",
    title: "Seated cat-cow",
    kind: "stretch",
    posture: "seated",
    area: "lower-back",
    mode: "reps",
    sets: 1,
    reps: 8,
    tempo: { up: 3, down: 3, upCue: "Arch, chest forward", downCue: "Round, chin in" },
    instructions: ["Hands on your knees.", "Arch your back as you breathe in, round it as you breathe out."],
  },
  {
    id: "wrist-stretch",
    title: "Wrist stretch",
    kind: "stretch",
    posture: "any",
    area: "wrists",
    mode: "hold",
    sets: 2,
    holdSec: 20,
    perSide: true,
    restSec: 3,
    instructions: ["Arm straight, palm up: gently pull the fingers back.", "Second set palm down: gently bend the hand down."],
  },
  {
    id: "finger-spread",
    title: "Fist to spread",
    kind: "exercise",
    posture: "any",
    area: "hands",
    mode: "reps",
    sets: 1,
    reps: 10,
    tempo: { up: 1, down: 1, upCue: "Make a fist", downCue: "Spread wide" },
    instructions: ["Both hands at once.", "Squeeze into a soft fist, then spread your fingers as wide as you can."],
  },
  {
    id: "leg-extensions",
    title: "Seated leg extensions",
    kind: "exercise",
    posture: "seated",
    area: "legs",
    mode: "reps",
    sets: 1,
    reps: 10,
    perSide: true,
    tempo: { ...SLOW, upCue: "Straighten", downCue: "Lower" },
    instructions: ["Sit near the edge of the chair.", "Straighten one knee until the leg is level, squeeze, lower slowly."],
  },
  {
    id: "ankle-circles",
    title: "Ankle circles",
    kind: "stretch",
    posture: "seated",
    area: "legs",
    mode: "reps",
    sets: 1,
    reps: 10,
    perSide: true,
    tempo: { up: 1, down: 1, upCue: "Circle", downCue: "Circle" },
    instructions: ["Lift one foot a little.", "Draw slow circles with your toes, five each way."],
  },
  // ---- standing --------------------------------------------------------------
  {
    id: "chair-squats",
    title: "Sit-to-stand",
    kind: "exercise",
    posture: "standing",
    area: "legs",
    mode: "reps",
    sets: 2,
    reps: 10,
    tempo: { ...SLOW, upCue: "Stand up", downCue: "Sit down slowly" },
    restSec: 15,
    instructions: ["Feet hip-width, arms crossed or forward.", "Stand all the way up, then lower slowly until you just touch the seat."],
    caution: "Use a chair that won't roll.",
  },
  {
    id: "desk-pushups",
    title: "Desk push-ups",
    kind: "exercise",
    posture: "standing",
    area: "upper-back",
    mode: "reps",
    sets: 2,
    reps: 10,
    tempo: { ...SLOW, upCue: "Push", downCue: "Lower" },
    restSec: 15,
    instructions: ["Hands on the desk edge, shoulder-width. Step back.", "Body straight: lower your chest to the desk, push back up."],
    caution: "Only on a desk that's stable and won't slide.",
  },
  {
    id: "calf-raises",
    title: "Calf raises",
    kind: "exercise",
    posture: "standing",
    area: "legs",
    mode: "reps",
    sets: 1,
    reps: 15,
    tempo: { up: 1, down: 2, upCue: "Rise", downCue: "Lower" },
    instructions: ["Stand tall, a hand on the desk for balance.", "Rise onto your toes, lower slowly."],
  },
  {
    id: "hip-flexor-stretch",
    title: "Hip flexor stretch",
    kind: "stretch",
    posture: "standing",
    area: "hips",
    mode: "hold",
    sets: 1,
    holdSec: 20,
    perSide: true,
    instructions: ["Step one foot back into a short lunge, hand on the desk.", "Tuck your hips under until you feel the front of the hip stretch."],
  },
  {
    id: "back-extension",
    title: "Standing back extension",
    kind: "stretch",
    posture: "standing",
    area: "lower-back",
    mode: "reps",
    sets: 1,
    reps: 5,
    tempo: { up: 3, down: 2, upCue: "Lean back gently", downCue: "Return" },
    instructions: ["Hands on your lower back, feet hip-width.", "Lean back gently, looking up a little, then return."],
    caution: "Small range. Stop if anything pinches.",
  },
  {
    id: "march",
    title: "March in place",
    kind: "exercise",
    posture: "standing",
    area: "full",
    mode: "timed",
    durationSec: 60,
    instructions: ["March on the spot, knees up, arms swinging.", "Easy pace: you should still be able to talk."],
  },
];

const BY_ID = new Map(ACTIVITIES.map((a) => [a.id, a]));

export function activityById(id: string): Activity | undefined {
  return BY_ID.get(id);
}

// ---- steps -----------------------------------------------------------------

export type Side = "left" | "right";

export type Step =
  | {
      type: "reps";
      reps: number;
      tempo: { up: number; down: number; upCue: string; downCue: string };
      set: number;
      sets: number;
      side?: Side;
    }
  | { type: "hold"; sec: number; set: number; sets: number; side?: Side }
  | { type: "timed"; sec: number }
  | { type: "breath"; cycles: number; pattern: readonly BreathPhase[] }
  | { type: "rest"; sec: number; label: string };

/** Pause to switch sides. */
const SWITCH_SEC = 3;

export function planSteps(activity: Activity): Step[] {
  switch (activity.mode) {
    case "timed":
      return [{ type: "timed", sec: activity.durationSec }];
    case "breath":
      return [{ type: "breath", cycles: activity.cycles, pattern: activity.pattern }];
    case "reps":
    case "hold": {
      const steps: Step[] = [];
      const sides: (Side | undefined)[] = activity.perSide ? ["left", "right"] : [undefined];
      for (let set = 1; set <= activity.sets; set++) {
        sides.forEach((side, index) => {
          if (index > 0) steps.push({ type: "rest", sec: SWITCH_SEC, label: "Switch sides" });
          const sideProp = side === undefined ? {} : { side };
          steps.push(
            activity.mode === "reps"
              ? { type: "reps", reps: activity.reps, tempo: activity.tempo, set, sets: activity.sets, ...sideProp }
              : { type: "hold", sec: activity.holdSec, set, sets: activity.sets, ...sideProp },
          );
        });
        if (set < activity.sets) {
          steps.push({ type: "rest", sec: activity.restSec ?? 10, label: "Rest" });
        }
      }
      return steps;
    }
  }
}

export function stepSeconds(step: Step): number {
  switch (step.type) {
    case "reps":
      return step.reps * (step.tempo.up + step.tempo.down);
    case "hold":
    case "timed":
    case "rest":
      return step.sec;
    case "breath":
      return step.cycles * step.pattern.reduce((sum, phase) => sum + phase.sec, 0);
  }
}

/** Estimated seconds including a few seconds to read and get in position. */
export function estimateSeconds(activity: Activity): number {
  const SETUP_SEC = 5;
  return SETUP_SEC + planSteps(activity).reduce((sum, step) => sum + stepSeconds(step), 0);
}

// ---- labels ------------------------------------------------------------------

/** "45 s", "2 min". */
export function durationText(seconds: number): string {
  return seconds < 90 ? `${Math.max(5, Math.round(seconds / 5) * 5)} s` : `${Math.round(seconds / 60)} min`;
}
