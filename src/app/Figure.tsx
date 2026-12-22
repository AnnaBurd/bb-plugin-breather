// Draws an activity's stick figure, moving in time with the current step.
import { useEffect, useState } from "react";
import type { Step } from "../core/activities.ts";
import { figureFrame, type FigureSpec, type Shape, type Tone } from "../core/figures.ts";
import { cn } from "@/lib/utils";

const STROKE: Record<Tone, string> = {
  body: "stroke-foreground",
  far: "stroke-muted-foreground",
  prop: "stroke-muted-foreground opacity-50",
  gaze: "stroke-muted-foreground",
};
const FILL: Record<Tone, string> = {
  body: "fill-foreground",
  far: "fill-muted-foreground",
  prop: "fill-muted-foreground",
  gaze: "fill-muted-foreground",
};

function ShapeView({ shape }: { shape: Shape }) {
  const width = shape.width ?? (shape.tone === "prop" ? 1.6 : 3);
  const dash = "dashed" in shape && shape.dashed ? "2 2" : undefined;
  const common = {
    strokeWidth: width,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    strokeDasharray: dash,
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
      // A filled circle with no outline is a dot; with an outline it's a head
      // that hides the limbs behind it.
      const fill = !shape.fill ? "fill-none" : width === 0 ? FILL[shape.tone] : "fill-card";
      return <circle cx={shape.at[0]} cy={shape.at[1]} r={shape.r} className={cn(STROKE[shape.tone], fill)} {...common} />;
    }
    case "path":
      return <path d={shape.d} className={cn(STROKE[shape.tone], shape.fill ? "fill-card" : "fill-none")} {...common} />;
  }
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
  const [now, setNow] = useState(() => Date.now());
  const moving = frozenAtMs === null && spec.b !== undefined;
  useEffect(() => {
    if (!moving) return;
    let frame = 0;
    let last = 0;
    const tick = (time: number) => {
      // ~30 fps is smooth enough for a stick figure.
      if (time - last >= 33) {
        last = time;
        setNow(Date.now());
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [moving]);

  const elapsedMs = frozenAtMs ?? Math.max(0, now - startedAt);
  const shapes = figureFrame(spec, step, elapsedMs, reducedMotion);
  return (
    <svg viewBox="0 0 120 100" role="img" aria-label={label} className={cn("h-auto w-full", className)}>
      {shapes.map((shape, i) => (
        <ShapeView key={i} shape={shape} />
      ))}
    </svg>
  );
}
