// Draws an activity's stick figure, moving in time with the current step.
// A faint copy of the end pose shows where the movement goes.
import { type ReactNode, useEffect, useState } from "react";
import type { Step } from "../core/activities.ts";
import {
  blendPose,
  figureFrame,
  figureShapes,
  type FigureSpec,
  mirrorShapes,
  type Shape,
  type Tone,
} from "../core/figures.ts";
import { cn } from "@/lib/utils";

const STROKE: Record<Tone, string> = {
  body: "stroke-foreground",
  far: "stroke-muted-foreground",
  prop: "stroke-muted-foreground opacity-40",
  gaze: "stroke-[var(--breather)]",
};
const FILL: Record<Tone, string> = {
  body: "fill-foreground",
  far: "fill-muted-foreground",
  prop: "fill-muted-foreground",
  gaze: "fill-[var(--breather)]",
};
/** Heads and filled paths take the stage colour so limbs behind them hide. */
const BACKDROP = "fill-[var(--figure-bg,var(--card))]";

function ShapeView({ shape }: { shape: Shape }) {
  const base = shape.width ?? (shape.tone === "prop" ? 1.5 : 2.7);
  const common = {
    strokeWidth: base,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    strokeDasharray: "dashed" in shape && shape.dashed ? "2 2" : undefined,
  };
  switch (shape.kind) {
    case "line":
      return (
        <line
          x1={shape.from[0]}
          y1={shape.from[1]}
          x2={shape.to[0]}
          y2={shape.to[1]}
          className={STROKE[shape.tone]}
          {...common}
        />
      );
    case "circle": {
      // A filled circle with no outline is a dot; with an outline it's a head.
      const fill = !shape.fill ? "fill-none" : shape.width === 0 ? FILL[shape.tone] : BACKDROP;
      return <circle cx={shape.at[0]} cy={shape.at[1]} r={shape.r} className={cn(STROKE[shape.tone], fill)} {...common} />;
    }
    case "path":
      return <path d={shape.d} className={cn(STROKE[shape.tone], shape.fill ? BACKDROP : "fill-none")} {...common} />;
  }
}

function Shapes({ shapes }: { shapes: Shape[] }) {
  return (
    <>
      {shapes.map((shape, i) => (
        <ShapeView key={i} shape={shape} />
      ))}
    </>
  );
}

/** The end pose as a faint outline (body only, no props). */
function ghostShapes(spec: FigureSpec, mirrored: boolean): Shape[] {
  if (spec.b === undefined) return [];
  const shapes = figureShapes(spec.b).filter((s) => s.tone === "body" || s.tone === "far");
  // Skip the ground line and fills so the ghost never hides the live figure.
  const outline = shapes.map((s) => (s.kind === "circle" ? { ...s, fill: false } : s.kind === "path" ? { ...s, fill: false } : s));
  return mirrored ? mirrorShapes(outline) : outline;
}

/** Re-render about 30 times a second while `active`. */
function useFrameClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    let last = 0;
    const tick = (time: number) => {
      if (time - last >= 33) {
        last = time;
        setNow(Date.now());
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active]);
  return now;
}

function Svg({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <svg viewBox="0 0 120 100" role="img" aria-label={label} className={cn("h-auto w-full", className)}>
      {children}
    </svg>
  );
}

/**
 * `startedAt` is when the step began (pauses already subtracted);
 * `frozenAtMs` stops the motion at that elapsed time while paused.
 */
export function Figure({
  spec,
  step,
  startedAt,
  frozenAtMs,
  reducedMotion,
  label,
  className,
}: {
  spec: FigureSpec;
  step: Step;
  startedAt: number;
  frozenAtMs: number | null;
  reducedMotion: boolean;
  label: string;
  className?: string;
}) {
  const now = useFrameClock(frozenAtMs === null && spec.b !== undefined);
  const elapsedMs = frozenAtMs ?? Math.max(0, now - startedAt);
  const mirrored = spec.mirrorLeft === true && "side" in step && step.side === "left";
  const showGhost = spec.oscillateSec === undefined && (step.type === "reps" || step.type === "hold");
  return (
    <Svg label={label} className={className}>
      {showGhost ? (
        <g className="opacity-15">
          <Shapes shapes={ghostShapes(spec, mirrored)} />
        </g>
      ) : null}
      <Shapes shapes={figureFrame(spec, step, elapsedMs, reducedMotion)} />
    </Svg>
  );
}

/** A looping preview of the movement, for the suggestion. */
export function PreviewFigure({
  spec,
  reducedMotion,
  label,
  className,
}: {
  spec: FigureSpec;
  reducedMotion: boolean;
  label: string;
  className?: string;
}) {
  const moving = !reducedMotion && spec.b !== undefined;
  const now = useFrameClock(moving);
  const periodMs = (spec.oscillateSec ?? 3) * 1000;
  const t = !moving ? (spec.b === undefined ? 0 : 1) : (1 - Math.cos((2 * Math.PI * now) / periodMs)) / 2;
  return (
    <Svg label={label} className={className}>
      <Shapes shapes={figureShapes(blendPose(spec.a, spec.b, t), spec.props)} />
    </Svg>
  );
}
