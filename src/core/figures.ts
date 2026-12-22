// Original stick-figure illustrations for break activities.
//
// Each activity has a pose A (start) and optionally a pose B (end of the
// movement). The player blends A→B with the rep tempo, so the picture moves
// with the counter. Geometry is pure: `figureShapes` returns lines, circles
// and paths in a 120×100 box that a renderer (React or an SVG string) draws.

import type { Step } from "./activities.ts";

export type Vec = [number, number];

/** Where a hand or foot should go: absolute, or relative to a body point. */
export type Target = { to: Vec; rel?: "head" | "hip" | "neck" | "nearHand" | "abs"; bend?: 1 | -1 };
/** [upper, lower] in degrees; see the FK notes in `sideSkeleton`. */
export type Angles = [number, number];
export type Limb = Angles | Target;

export type HandStyle = "none" | "fist" | "open";

export type Pose = {
  view: "side" | "front";
  /** Seated front view draws foreshortened thighs. */
  seated?: boolean;
  hip: Vec;
  /** Torso lean in degrees: side view + forward; front view + to the right. */
  torso: number;
  /** Head tilt relative to the torso: side + nod down; front + toward right shoulder. */
  head: number;
  /** Side view: move the head back (−) or forward (+), e.g. chin tucks. */
  headShift?: number;
  /** Raise the shoulders along the torso (shrug). */
  shrug?: number;
  /** Side view: pull the shoulders back (−) or forward (+). */
  shoulderShift?: number;
  /** Front view: 1 = square to the viewer, smaller = turned (twist). */
  shoulderWidth?: number;
  /** Side view: bend the spine: + rounds the back, − arches it. */
  spine?: number;
  /** Side view: [far, near]. Front view: [left, right] (viewer's). */
  arms: [Limb, Limb];
  legs: [Limb, Limb];
  /** Side view: the near hand's angle relative to the forearm (wrist bend). */
  nearWrist?: number;
  /** Side view: toe angle for [far, near] feet; + points the toes down. */
  toes?: [number, number];
  hands?: HandStyle;
  /** Front view: which way the face points (twist, look aside); −1..1. */
  face?: number;
  gaze?: "far" | "near" | "closed";
};

export type Prop = "chair" | "desk" | "tree" | "glass";

export type FigureSpec = {
  a: Pose;
  b?: Pose;
  props?: Prop[];
  /** Front-view per-side exercises mirror for the left side. */
  mirrorLeft?: boolean;
  /** Timed activities that move continuously (walk, march). */
  oscillateSec?: number;
};

export type Shape =
  | { kind: "line"; from: Vec; to: Vec; tone: Tone; width?: number; dashed?: boolean }
  | { kind: "circle"; at: Vec; r: number; tone: Tone; fill?: boolean; width?: number; dashed?: boolean }
  | { kind: "path"; d: string; tone: Tone; width?: number; fill?: boolean };

/** body = near side, far = limbs behind, prop = furniture, gaze = sight lines. */
export type Tone = "body" | "far" | "prop" | "gaze";

// ---- geometry ---------------------------------------------------------------

const GROUND = 94;
const L = { torso: 27, neck: 4, headR: 6.5, upper: 13, fore: 12, thigh: 17, shin: 18, foot: 5, hand: 3.5 };
const RAD = Math.PI / 180;

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]];
const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k];
/** Unit vector for an angle measured from straight down, + toward +x. */
const down = (deg: number): Vec => [Math.sin(deg * RAD), Math.cos(deg * RAD)];
/** Unit vector for an angle measured from straight up, + toward +x. */
const up = (deg: number): Vec => [Math.sin(deg * RAD), -Math.cos(deg * RAD)];

/** Two-bone IK: the middle joint for a chain root→target; bend picks the side. */
export function solveTwoBone(root: Vec, target: Vec, a: number, b: number, bend: 1 | -1): { mid: Vec; end: Vec } {
  const dx = target[0] - root[0];
  const dy = target[1] - root[1];
  const dist = Math.hypot(dx, dy);
  const d = Math.min(Math.max(dist, Math.abs(a - b) + 0.01), a + b - 0.01);
  const base = Math.atan2(dy, dx);
  const cos = (a * a + d * d - b * b) / (2 * a * d);
  const angle = base + bend * Math.acos(Math.min(1, Math.max(-1, cos)));
  const mid: Vec = [root[0] + a * Math.cos(angle), root[1] + a * Math.sin(angle)];
  // Reach as far as possible toward the target.
  const end: Vec = [root[0] + (dx / (dist || 1)) * d, root[1] + (dy / (dist || 1)) * d];
  return { mid, end };
}

type Anchors = { head: Vec; hip: Vec; neck: Vec; nearHand?: Vec };

function resolveTarget(t: Target, anchors: Anchors): Vec {
  const rel = t.rel ?? "abs";
  if (rel === "abs") return t.to;
  const base = anchors[rel];
  return base === undefined ? t.to : add(base, t.to);
}

function isTarget(limb: Limb): limb is Target {
  return !Array.isArray(limb);
}

/**
 * Side view, facing right. Arms: [upper, elbow] where upper is measured from
 * straight down (+ forward) and the forearm adds the elbow angle. Legs:
 * [thigh, knee] where the thigh is from straight down (+ forward) and the
 * shin is thigh − knee (knees bend backward).
 */
function sideSkeleton(p: Pose, shapes: Shape[]): Anchors & { feet: Vec[] } {
  const hip = p.hip;
  const torsoDir = up(p.torso);
  const neck = add(hip, scale(torsoDir, L.torso));
  const shoulder = add(
    add(hip, scale(torsoDir, L.torso - 3 + (p.shrug ?? 0))),
    [p.shoulderShift ?? 0, 0],
  );
  const head = add(add(neck, scale(up(p.torso + p.head), L.neck + L.headR)), [p.headShift ?? 0, 0]);
  const anchors: Anchors = { head, hip, neck };

  // Spine: a curve from hip to neck; + bows backward (rounded back).
  const mid = scale(add(hip, neck), 0.5);
  const normal: Vec = [-torsoDir[1], torsoDir[0]]; // perpendicular, pointing back-ish
  const ctrl = add(mid, scale(normal, -(p.spine ?? 0)));
  const torsoPath = `M${hip[0]} ${hip[1]} Q${ctrl[0]} ${ctrl[1]} ${neck[0]} ${neck[1]}`;

  const feet: Vec[] = [];
  const leg = (limb: Limb, tone: Tone, toe: number) => {
    let knee: Vec;
    let foot: Vec;
    if (isTarget(limb)) {
      ({ mid: knee, end: foot } = solveTwoBone(hip, resolveTarget(limb, anchors), L.thigh, L.shin, limb.bend ?? -1));
    } else {
      knee = add(hip, scale(down(limb[0]), L.thigh));
      foot = add(knee, scale(down(limb[0] - limb[1]), L.shin));
    }
    shapes.push({ kind: "line", from: hip, to: knee, tone }, { kind: "line", from: knee, to: foot, tone });
    shapes.push({ kind: "line", from: foot, to: add(foot, scale(down(90 + toe), L.foot)), tone });
    feet.push(foot);
  };
  const arm = (limb: Limb, tone: Tone, wrist: number | undefined) => {
    let elbow: Vec;
    let hand: Vec;
    if (isTarget(limb)) {
      ({ mid: elbow, end: hand } = solveTwoBone(shoulder, resolveTarget(limb, anchors), L.upper, L.fore, limb.bend ?? 1));
    } else {
      elbow = add(shoulder, scale(down(limb[0]), L.upper));
      hand = add(elbow, scale(down(limb[0] + limb[1]), L.fore));
    }
    shapes.push({ kind: "line", from: shoulder, to: elbow, tone }, { kind: "line", from: elbow, to: hand, tone });
    if (wrist !== undefined) {
      const foreDir = scale(add(hand, scale(elbow, -1)), 1 / L.fore);
      const foreAngle = Math.atan2(foreDir[0], foreDir[1]) / RAD;
      const tip = add(hand, scale(down(foreAngle + wrist), L.hand));
      shapes.push({ kind: "line", from: hand, to: tip, tone });
      return tip;
    }
    return hand;
  };

  const [farToe, nearToe] = p.toes ?? [0, 0];
  // Far limbs first so the near ones draw on top.
  leg(p.legs[0], "far", farToe);
  const nearHand = arm(p.arms[1], "body", p.nearWrist);
  anchors.nearHand = nearHand;
  arm(p.arms[0], "far", undefined);
  shapes.push({ kind: "path", d: torsoPath, tone: "body" });
  leg(p.legs[1], "body", nearToe);
  // Re-draw the near arm above the torso.
  arm(p.arms[1], "body", p.nearWrist);
  shapes.push({ kind: "circle", at: head, r: L.headR, tone: "body", fill: true });

  const facing = up(p.torso + p.head);
  // Facing right: the face is on the +x side of the head, perpendicular to "up".
  const forward: Vec = [-facing[1], facing[0]];
  const eye = add(add(head, scale(forward, 3)), scale(facing, 1));
  if (p.gaze === "closed") {
    shapes.push({ kind: "line", from: add(eye, [-1.2, 0]), to: add(eye, [1.2, 0]), tone: "body", width: 1 });
  } else {
    shapes.push({ kind: "circle", at: eye, r: 0.9, tone: "body", fill: true, width: 0 });
  }
  if (p.gaze === "far") {
    shapes.push({ kind: "line", from: eye, to: [104, 30], tone: "gaze", width: 1, dashed: true });
  } else if (p.gaze === "near") {
    shapes.push({ kind: "line", from: eye, to: nearHand, tone: "gaze", width: 1, dashed: true });
  }
  return { ...anchors, feet };
}

/**
 * Front view. Arms: [abduction, elbow]: the upper arm is measured from
 * straight down, + outward; the forearm adds the elbow angle (+ further
 * around, toward up and in). Legs likewise; seated legs are foreshortened.
 */
function frontSkeleton(p: Pose, shapes: Shape[]): Anchors {
  const hip = p.hip;
  const torsoDir = up(p.torso);
  const neck = add(hip, scale(torsoDir, L.torso));
  const across: Vec = [torsoDir[1] * -1, torsoDir[0]]; // to the viewer's right
  const width = 9 * (p.shoulderWidth ?? 1);
  const shoulderBase = add(hip, scale(torsoDir, L.torso - 3 + (p.shrug ?? 0)));
  const shoulders: [Vec, Vec] = [add(shoulderBase, scale(across, -width)), add(shoulderBase, scale(across, width))];
  const head = add(neck, scale(up(p.torso + p.head), L.neck + L.headR));
  const anchors: Anchors = { head, hip, neck };
  const hips: [Vec, Vec] = [add(hip, [-4, 0]), add(hip, [4, 0])];

  // Legs
  for (const side of [0, 1] as const) {
    const sign = side === 0 ? -1 : 1;
    const limb = p.legs[side];
    if (p.seated) {
      const knee = add(hips[side], [sign * 2, 4]);
      const foot: Vec = [knee[0] + sign * 1, GROUND];
      shapes.push({ kind: "line", from: hips[side], to: knee, tone: "body" });
      shapes.push({ kind: "line", from: knee, to: foot, tone: "body" });
      shapes.push({ kind: "line", from: foot, to: add(foot, [sign * 3, 0]), tone: "body" });
    } else if (!isTarget(limb)) {
      const dir = (deg: number): Vec => [sign * Math.sin(deg * RAD), Math.cos(deg * RAD)];
      const knee = add(hips[side], scale(dir(limb[0]), L.thigh));
      const foot = add(knee, scale(dir(limb[0] + limb[1]), L.shin));
      shapes.push({ kind: "line", from: hips[side], to: knee, tone: "body" });
      shapes.push({ kind: "line", from: knee, to: foot, tone: "body" });
      shapes.push({ kind: "line", from: foot, to: add(foot, [sign * 3, 0]), tone: "body" });
    }
  }
  shapes.push({ kind: "line", from: hips[0], to: hips[1], tone: "body" });
  shapes.push({ kind: "path", d: `M${hip[0]} ${hip[1]} L${neck[0]} ${neck[1]}`, tone: "body" });
  shapes.push({ kind: "line", from: shoulders[0], to: shoulders[1], tone: "body" });

  // Arms
  for (const side of [0, 1] as const) {
    const sign = side === 0 ? -1 : 1;
    const limb = p.arms[side];
    let elbow: Vec;
    let hand: Vec;
    if (isTarget(limb)) {
      ({ mid: elbow, end: hand } = solveTwoBone(shoulders[side], resolveTarget(limb, anchors), L.upper, L.fore, (limb.bend ?? 1) * -sign as 1 | -1));
    } else {
      const dir = (deg: number): Vec => [sign * Math.sin(deg * RAD), Math.cos(deg * RAD)];
      elbow = add(shoulders[side], scale(dir(limb[0]), L.upper));
      hand = add(elbow, scale(dir(limb[0] + limb[1]), L.fore));
    }
    shapes.push({ kind: "line", from: shoulders[side], to: elbow, tone: "body" });
    shapes.push({ kind: "line", from: elbow, to: hand, tone: "body" });
    drawHand(shapes, hand, p.hands ?? "none");
  }

  shapes.push({ kind: "circle", at: head, r: L.headR, tone: "body", fill: true });
  // Face direction: a small nose mark; eyes as two dots.
  const face = p.face ?? 0;
  const faceDir = up(p.torso + p.head);
  const faceAcross: Vec = [faceDir[1] * -1, faceDir[0]];
  for (const e of [-1, 1]) {
    const eye = add(add(head, scale(faceAcross, e * 2.2 + face * 2.5)), scale(faceDir, 1));
    if (p.gaze === "closed") {
      shapes.push({ kind: "line", from: add(eye, [-0.9, 0]), to: add(eye, [0.9, 0]), tone: "body", width: 1 });
    } else {
      shapes.push({ kind: "circle", at: eye, r: 0.8, tone: "body", fill: true, width: 0 });
    }
  }
  return anchors;
}

function drawHand(shapes: Shape[], at: Vec, style: HandStyle) {
  if (style === "fist") {
    shapes.push({ kind: "circle", at, r: 2.2, tone: "body", fill: true, width: 0 });
  } else if (style === "open") {
    for (const deg of [-60, -30, 0, 30, 60]) {
      shapes.push({ kind: "line", from: at, to: add(at, scale(up(deg), 3.6)), tone: "body", width: 1.4 });
    }
  }
}

function propShapes(prop: Prop, pose: Pose, nearHand: Vec | undefined): Shape[] {
  const x = pose.hip[0];
  switch (prop) {
    case "chair": {
      if (pose.view === "front") {
        const seatY = 77;
        return [
          { kind: "line", from: [x - 13, seatY], to: [x + 13, seatY], tone: "prop" },
          { kind: "line", from: [x - 11, seatY], to: [x - 11, GROUND], tone: "prop" },
          { kind: "line", from: [x + 11, seatY], to: [x + 11, GROUND], tone: "prop" },
        ];
      }
      const cx = 40; // the chair stays put while the body moves
      const seatY = 76;
      return [
        { kind: "line", from: [cx - 9, seatY], to: [cx + 12, seatY], tone: "prop" },
        { kind: "line", from: [cx - 9, seatY], to: [cx - 11, 48], tone: "prop" },
        { kind: "line", from: [cx - 8, seatY], to: [cx - 8, GROUND], tone: "prop" },
        { kind: "line", from: [cx + 11, seatY], to: [cx + 11, GROUND], tone: "prop" },
      ];
    }
    case "desk": {
      const top = 66;
      return [
        { kind: "line", from: [84, top], to: [118, top], tone: "prop", width: 2.5 },
        { kind: "line", from: [88, top], to: [88, GROUND], tone: "prop" },
        { kind: "line", from: [114, top], to: [114, GROUND], tone: "prop" },
      ];
    }
    case "tree":
      return [
        { kind: "path", d: "M104 14 L96 34 L112 34 Z", tone: "prop" },
        { kind: "path", d: "M104 24 L94 46 L114 46 Z", tone: "prop" },
        { kind: "line", from: [104, 46], to: [104, 56], tone: "prop" },
      ];
    case "glass":
      if (nearHand === undefined) return [];
      return [
        {
          kind: "path",
          d: `M${nearHand[0] - 2} ${nearHand[1] - 5} L${nearHand[0] - 1.4} ${nearHand[1] + 2} L${nearHand[0] + 2.4} ${nearHand[1] + 2} L${nearHand[0] + 3} ${nearHand[1] - 5}`,
          tone: "prop",
          width: 1.4,
        },
      ];
  }
}

export function figureShapes(pose: Pose, props: readonly Prop[] = []): Shape[] {
  const body: Shape[] = [];
  const anchors = pose.view === "side" ? sideSkeleton(pose, body) : frontSkeleton(pose, body);
  const before = props.filter((p) => p !== "glass").flatMap((p) => propShapes(p, pose, anchors.nearHand));
  const after = props.filter((p) => p === "glass").flatMap((p) => propShapes(p, pose, anchors.nearHand));
  const ground: Shape = { kind: "line", from: [4, GROUND + 0.5], to: [116, GROUND + 0.5], tone: "prop", width: 1 };
  return [ground, ...before, ...body, ...after];
}

// ---- blending -------------------------------------------------------------------

/** Linear blend of two poses with the same structure; t in 0..1. */
export function blendPose(a: Pose, b: Pose | undefined, t: number): Pose {
  if (b === undefined || t <= 0) return a;
  if (t >= 1) return b;
  return blend(a, b, t) as Pose;
}

function blend(a: unknown, b: unknown, t: number): unknown {
  if (typeof a === "number" && typeof b === "number") return a + (b - a) * t;
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) return a.map((x, i) => blend(x, b[i], t));
  if (a !== null && b !== null && typeof a === "object" && typeof b === "object") {
    const out: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const av = (a as Record<string, unknown>)[key];
      const bv = (b as Record<string, unknown>)[key];
      out[key] = av === undefined ? bv : bv === undefined ? av : blend(av, bv, t);
    }
    return out;
  }
  return t < 0.5 ? a : b;
}

export function mirrorShapes(shapes: Shape[]): Shape[] {
  const m = (v: Vec): Vec => [120 - v[0], v[1]];
  return shapes.map((s) => {
    switch (s.kind) {
      case "line":
        return { ...s, from: m(s.from), to: m(s.to) };
      case "circle":
        return { ...s, at: m(s.at) };
      case "path":
        return { ...s, d: s.d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_, x, y) => `${120 - Number(x)} ${y}`) };
    }
  });
}

// ---- poses --------------------------------------------------------------------

const SEAT_HIP: Vec = [40, 74];
const STAND_HIP: Vec = [50, 59];
const handsOnThighs: [Limb, Limb] = [
  { to: [50, 72], bend: 1 },
  { to: [53, 72], bend: 1 },
];
const seatedFeet: [Limb, Limb] = [
  { to: [55, GROUND], bend: -1 },
  { to: [58, GROUND], bend: -1 },
];
const seated = (patch: Partial<Pose> = {}): Pose => ({
  view: "side",
  hip: SEAT_HIP,
  torso: 0,
  head: 0,
  arms: handsOnThighs,
  legs: seatedFeet,
  ...patch,
});
const standing = (patch: Partial<Pose> = {}): Pose => ({
  view: "side",
  hip: STAND_HIP,
  torso: 0,
  head: 0,
  arms: [
    [-4, 8],
    [4, 8],
  ],
  legs: [
    { to: [48, GROUND], bend: 1 },
    { to: [52, GROUND], bend: 1 },
  ],
  ...patch,
});
const seatedFront = (patch: Partial<Pose> = {}): Pose => ({
  view: "front",
  seated: true,
  hip: [60, 74],
  torso: 0,
  head: 0,
  arms: [
    [8, 40],
    [8, 40],
  ],
  legs: [
    [0, 0],
    [0, 0],
  ],
  ...patch,
});

export const FIGURES: Record<string, FigureSpec> = {
  "eyes-20-20-20": { props: ["chair", "tree"], a: seated({ gaze: "far" }) },
  "eyes-near-far": {
    props: ["chair", "tree"],
    a: seated({ gaze: "near", arms: [handsOnThighs[0], { to: [64, 38], bend: 1 }] }),
    b: seated({ gaze: "far", arms: [handsOnThighs[0], { to: [64, 38], bend: 1 }] }),
  },
  "eyes-palming": {
    props: ["chair"],
    a: seated({
      torso: 12,
      head: 12,
      gaze: "closed",
      arms: [
        { to: [5, 1], rel: "head", bend: 1 },
        { to: [6, 2], rel: "head", bend: 1 },
      ],
    }),
  },
  "drink-water": {
    props: ["chair", "glass"],
    a: seated({ arms: [handsOnThighs[0], { to: [7, 16], rel: "head", bend: 1 }] }),
    b: seated({ head: -12, arms: [handsOnThighs[0], { to: [7, 6], rel: "head", bend: 1 }] }),
  },
  walk: {
    oscillateSec: 1.1,
    a: standing({
      arms: [
        [25, 15],
        [-25, 15],
      ],
      legs: [
        [-18, 8],
        [20, 10],
      ],
    }),
    b: standing({
      arms: [
        [-25, 15],
        [25, 15],
      ],
      legs: [
        [20, 10],
        [-18, 8],
      ],
    }),
  },
  "chin-tucks": {
    props: ["chair"],
    a: seated(),
    b: seated({ headShift: -3.5, head: 6 }),
  },
  "shoulder-rolls": {
    props: ["chair"],
    a: seated(),
    b: seated({ shrug: 3.5, shoulderShift: -2 }),
  },
  "scapular-squeeze": {
    props: ["chair"],
    a: seated({
      arms: [
        [8, 85],
        [8, 85],
      ],
    }),
    b: seated({
      torso: -4,
      shoulderShift: -2,
      arms: [
        [-28, 85],
        [-28, 85],
      ],
    }),
  },
  "upper-trap-stretch": {
    props: ["chair"],
    mirrorLeft: true,
    a: seatedFront(),
    b: seatedFront({
      head: 28,
      arms: [
        [8, 40],
        { to: [-3, -6], rel: "head", bend: 1 },
      ],
    }),
  },
  "seated-twist": {
    props: ["chair"],
    mirrorLeft: true,
    a: seatedFront(),
    b: seatedFront({
      shoulderWidth: 0.45,
      face: 0.9,
      arms: [
        { to: [6, 4], rel: "hip", bend: 1 },
        [35, 10],
      ],
    }),
  },
  "seated-cat-cow": {
    props: ["chair"],
    a: seated({ torso: -4, head: -18, spine: -4, arms: [{ to: [56, 70], bend: 1 }, { to: [58, 70], bend: 1 }] }),
    b: seated({ torso: 14, head: 28, spine: 5, arms: [{ to: [56, 70], bend: 1 }, { to: [58, 70], bend: 1 }] }),
  },
  "wrist-stretch": {
    props: ["chair"],
    a: seated({
      nearWrist: 0,
      arms: [
        { to: [2, -1.5], rel: "nearHand", bend: 1 },
        [88, 0],
      ],
    }),
    b: seated({
      nearWrist: -75,
      arms: [
        { to: [0, -2], rel: "nearHand", bend: 1 },
        [88, 0],
      ],
    }),
  },
  "finger-spread": {
    props: ["chair"],
    a: seatedFront({
      hands: "fist",
      arms: [
        [20, 135],
        [20, 135],
      ],
    }),
    b: seatedFront({
      hands: "open",
      arms: [
        [20, 135],
        [20, 135],
      ],
    }),
  },
  "leg-extensions": {
    props: ["chair"],
    a: seated({ legs: [seatedFeet[0], [90, 90]] }),
    b: seated({ legs: [seatedFeet[0], [90, 4]], toes: [0, -20] }),
  },
  "ankle-circles": {
    props: ["chair"],
    a: seated({ legs: [seatedFeet[0], [75, 55]], toes: [0, -30] }),
    b: seated({ legs: [seatedFeet[0], [75, 55]], toes: [0, 35] }),
  },
  "chair-squats": {
    props: ["chair"],
    a: seated({
      hip: [41, 74],
      torso: 22,
      arms: [
        [82, 0],
        [82, 0],
      ],
      legs: [
        { to: [52, GROUND], bend: -1 },
        { to: [55, GROUND], bend: -1 },
      ],
    }),
    b: seated({
      hip: [50, 59.5],
      torso: 2,
      arms: [
        [82, 0],
        [82, 0],
      ],
      legs: [
        { to: [52, GROUND], bend: -1 },
        { to: [55, GROUND], bend: -1 },
      ],
    }),
  },
  "desk-pushups": {
    props: ["desk"],
    a: standing({
      hip: [50, 67],
      torso: 56,
      head: -10,
      arms: [
        { to: [86, 66], bend: -1 },
        { to: [88, 66], bend: -1 },
      ],
      legs: [
        { to: [27, GROUND], bend: 1 },
        { to: [30, GROUND], bend: 1 },
      ],
    }),
    b: standing({
      hip: [55, 71],
      torso: 68,
      head: -15,
      arms: [
        { to: [86, 66], bend: -1 },
        { to: [88, 66], bend: -1 },
      ],
      legs: [
        { to: [27, GROUND], bend: 1 },
        { to: [30, GROUND], bend: 1 },
      ],
    }),
  },
  "calf-raises": {
    props: ["desk"],
    a: standing({ hip: [66, 59], arms: [[-4, 8], { to: [88, 66], bend: 1 }], legs: [{ to: [64, GROUND], bend: 1 }, { to: [68, GROUND], bend: 1 }] }),
    b: standing({
      hip: [66, 55.5],
      arms: [[-4, 8], { to: [88, 66], bend: 1 }],
      legs: [
        { to: [64, GROUND - 3.5], bend: 1 },
        { to: [68, GROUND - 3.5], bend: 1 },
      ],
      toes: [40, 40],
    }),
  },
  "hip-flexor-stretch": {
    a: standing(),
    b: standing({
      hip: [48, 66],
      torso: -4,
      arms: [
        { to: [8, -2], rel: "hip", bend: 1 },
        { to: [10, -2], rel: "hip", bend: 1 },
      ],
      legs: [
        { to: [28, GROUND], bend: 1 },
        { to: [66, GROUND], bend: -1 },
      ],
      toes: [-25, 0],
    }),
  },
  "back-extension": {
    a: standing({ arms: [{ to: [-5, -6], rel: "hip", bend: -1 }, { to: [-4, -6], rel: "hip", bend: -1 }] }),
    b: standing({
      hip: [52, 59],
      torso: -16,
      head: -16,
      arms: [
        { to: [-5, -6], rel: "hip", bend: -1 },
        { to: [-4, -6], rel: "hip", bend: -1 },
      ],
    }),
  },
  march: {
    oscillateSec: 1.2,
    a: standing({
      arms: [
        [30, 30],
        [-30, 30],
      ],
      legs: [
        [0, 0],
        [75, 85],
      ],
    }),
    b: standing({
      arms: [
        [-30, 30],
        [30, 30],
      ],
      legs: [
        [75, 85],
        [0, 0],
      ],
    }),
  },
};

export function figureFor(activityId: string): FigureSpec | undefined {
  return FIGURES[activityId];
}

// ---- motion -------------------------------------------------------------------

const HOLD_EASE_MS = 1200;
const smooth = (x: number): number => {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
};

/**
 * How far from pose A (0) toward pose B (1) the figure is, `elapsedMs` into
 * a step. Reps follow the tempo (up moves to B, down back to A), holds ease
 * into B and stay, walking oscillates, rests show A. With reduced motion the
 * figure snaps between the two poses instead of moving.
 */
export function figureProgress(
  spec: FigureSpec,
  step: Step,
  elapsedMs: number,
  reducedMotion = false,
): number {
  if (spec.b === undefined) return 0;
  switch (step.type) {
    case "reps": {
      const upMs = step.tempo.up * 1000;
      const periodMs = upMs + step.tempo.down * 1000;
      const within = elapsedMs % periodMs;
      if (reducedMotion) return within < upMs ? 1 : 0;
      return within < upMs ? smooth(within / upMs) : 1 - smooth((within - upMs) / (periodMs - upMs));
    }
    case "hold":
      return reducedMotion ? 1 : smooth(elapsedMs / HOLD_EASE_MS);
    case "timed": {
      if (spec.oscillateSec === undefined) return reducedMotion ? 1 : smooth(elapsedMs / HOLD_EASE_MS);
      if (reducedMotion) return 0;
      return (1 - Math.cos((2 * Math.PI * elapsedMs) / (spec.oscillateSec * 1000))) / 2;
    }
    case "rest":
    case "breath":
      return 0;
  }
}

/** The shapes to draw for an activity at a moment of a step. */
export function figureFrame(
  spec: FigureSpec,
  step: Step,
  elapsedMs: number,
  reducedMotion = false,
): Shape[] {
  const pose = blendPose(spec.a, spec.b, figureProgress(spec, step, elapsedMs, reducedMotion));
  const shapes = figureShapes(pose, spec.props);
  const left = "side" in step && step.side === "left";
  return spec.mirrorLeft && left ? mirrorShapes(shapes) : shapes;
}
