// Plays a break: one activity, shown large and calm. A moving figure, a
// count or timer with its cue, one instruction line at a time, and as few
// controls as possible (pause, and "Rep done" when counting by hand).
// Calls onFinish once with what ran.
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type Activity, planSteps, type Step, stepSeconds } from "../core/activities.ts";
import { CLOSINGS, pickClosing } from "../core/copy.ts";
import { figureFor } from "../core/figures.ts";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Figure } from "./Figure.tsx";
import { lastClosing, rememberClosing } from "./identity.ts";
import { clockText, Stage, useNow, usePrefersReducedMotion } from "./ui.tsx";

export type BreakItemResult = {
  activityId: string;
  completed: boolean;
  skipped: boolean;
  repsDone: number | null;
};

const GET_READY: Step = { type: "rest", sec: 5, label: "Get ready" };
const INSTRUCTION_EVERY_MS = 6000;
const SAFETY = "Move gently and stop if anything hurts.";

type PlayerState = {
  stepIndex: number;
  stepStartedAt: number;
  pausedAt: number | null;
  pausedTotal: number;
  manualReps: number;
  repsDone: number;
  done: boolean;
};

function isStepComplete(step: Step, elapsedMs: number, auto: boolean, manualReps: number): boolean {
  if (step.type === "reps" && !auto) return manualReps >= step.reps;
  return elapsedMs >= stepSeconds(step) * 1000;
}

export function BreakPlayer({
  activity,
  defaultAuto: auto,
  onFinish,
  endRef,
}: {
  activity: Activity;
  defaultAuto: boolean;
  onFinish: (endedBy: "completed" | "user", items: BreakItemResult[]) => void;
  /** Set to a function that ends the break (used for Escape). */
  endRef: { current: (() => void) | null };
}) {
  const [steps] = useState(() => [GET_READY, ...planSteps(activity)]);
  const [state, setState] = useState<PlayerState>(() => ({
    stepIndex: 0,
    stepStartedAt: Date.now(),
    pausedAt: null,
    pausedTotal: 0,
    manualReps: 0,
    repsDone: 0,
    done: false,
  }));
  const [closingIndex] = useState(() => pickClosing(lastClosing()));
  const closing = CLOSINGS[closingIndex]!;
  useEffect(() => {
    if (state.done) rememberClosing(closingIndex);
  }, [state.done, closingIndex]);
  const reducedMotion = usePrefersReducedMotion();
  const now = useNow(100, !state.done && state.pausedAt === null);

  const step = steps[state.stepIndex]!;
  const elapsedMs = Math.max(0, (state.pausedAt ?? now) - state.stepStartedAt - state.pausedTotal);
  const paused = state.pausedAt !== null;
  const counted = activity.mode === "reps";

  const nextStep = useCallback(() => {
    setState((s) => {
      if (s.done) return s;
      const current = steps[s.stepIndex]!;
      const repsDone = s.repsDone + (current.type === "reps" ? (auto ? current.reps : s.manualReps) : 0);
      if (s.stepIndex + 1 < steps.length) {
        return { ...s, stepIndex: s.stepIndex + 1, stepStartedAt: Date.now(), pausedAt: null, pausedTotal: 0, manualReps: 0, repsDone };
      }
      return { ...s, repsDone, done: true, pausedAt: null };
    });
  }, [auto, steps]);

  // Advance when the step is over.
  useEffect(() => {
    if (state.done || paused) return;
    if (isStepComplete(step, elapsedMs, auto, state.manualReps)) nextStep();
  }, [now, state.done, paused, state.manualReps, step, elapsedMs, auto, nextStep]);

  const results = (): BreakItemResult[] => [
    { activityId: activity.id, completed: state.done, skipped: false, repsDone: counted ? state.repsDone : null },
  ];
  const end = () => onFinish(state.done ? "completed" : "user", results());
  endRef.current = end;

  const togglePause = () =>
    setState((s) =>
      s.pausedAt === null
        ? { ...s, pausedAt: Date.now() }
        : { ...s, pausedTotal: s.pausedTotal + (Date.now() - s.pausedAt), pausedAt: null },
    );
  const repDone = () => setState((s) => ({ ...s, manualReps: s.manualReps + 1 }));

  const spec = figureFor(activity.id);
  const lines = step === GET_READY ? [activity.caution ?? SAFETY] : activity.instructions;
  const line = lines[Math.floor(now / INSTRUCTION_EVERY_MS) % lines.length]!;
  const manualReps = step.type === "reps" && !auto;

  return (
    <div className="flex flex-col">
      <Button
        variant="ghost"
        size="icon"
        className="absolute right-3 top-3 z-20 size-8 text-muted-foreground"
        aria-label="End break (Esc)"
        onClick={end}
      >
        <Icon name="X" className="size-4" />
      </Button>

      <div className="flex flex-col items-center gap-5 px-6 pb-6 pt-6">
        <h2 className="flex min-h-7 items-center px-8 text-center text-xl font-semibold text-balance">
          {state.done ? closing.title : activity.title}
        </h2>
        <Stage className="h-[min(300px,36vh)] min-h-[170px] w-full">
          {state.done ? (
            <div className="flex size-20 items-center justify-center rounded-full bg-[var(--breather)] text-white motion-safe:animate-in motion-safe:zoom-in-50">
              <Icon name="Check" className="size-10" />
            </div>
          ) : spec === undefined ? (
            <BreathCircle step={step} elapsedMs={elapsedMs} reducedMotion={reducedMotion || paused} />
          ) : (
            <Figure
              key={state.stepIndex}
              spec={spec}
              step={step}
              startedAt={state.stepStartedAt + state.pausedTotal}
              frozenAtMs={paused ? elapsedMs : null}
              reducedMotion={reducedMotion}
              label={`How to do it: ${activity.title}`}
              className="h-full w-auto max-w-full"
            />
          )}
        </Stage>

        {state.done ? (
          <div className="h-[118px]" aria-hidden="true" />
        ) : (
          <Counter step={step} elapsedMs={elapsedMs} auto={auto} manualReps={state.manualReps} />
        )}

        <p
          key={state.done ? "done" : line}
          className="flex min-h-10 max-w-md items-center justify-center text-center text-sm text-balance text-muted-foreground motion-safe:animate-in motion-safe:fade-in-0"
        >
          {state.done ? closing.line : line}
        </p>

        <div className="flex h-11 items-center gap-3">
          {state.done ? (
            <Button autoFocus className="h-11 rounded-full px-8" onClick={end}>
              Back to work
            </Button>
          ) : (
            <>
              <Button
                variant={manualReps ? "outline" : "secondary"}
                size="icon"
                className="size-11 rounded-full"
                aria-label={paused ? "Resume" : "Pause"}
                onClick={togglePause}
              >
                <Icon name={paused ? "Play" : "Pause"} className="size-5" />
              </Button>
              {manualReps ? (
                <Button autoFocus className="h-11 rounded-full px-6" onClick={repDone} disabled={paused}>
                  Rep done
                </Button>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Counter({ step, elapsedMs, auto, manualReps }: { step: Step; elapsedMs: number; auto: boolean; manualReps: number }) {
  const side = "side" in step && step.side !== undefined ? (step.side === "left" ? "Left side" : "Right side") : null;
  let big: ReactNode;
  let cue: ReactNode = null;
  switch (step.type) {
    case "reps": {
      const upMs = step.tempo.up * 1000;
      const periodMs = upMs + step.tempo.down * 1000;
      const goingUp = elapsedMs % periodMs < upMs;
      const count = auto ? Math.min(step.reps, Math.floor(elapsedMs / periodMs) + 1) : manualReps;
      big = (
        <>
          {count}
          <span className="text-2xl font-normal text-muted-foreground"> / {step.reps}</span>
        </>
      );
      cue = auto ? (goingUp ? step.tempo.upCue : step.tempo.downCue) : "At your own pace";
      break;
    }
    case "hold":
      big = clockText(step.sec - elapsedMs / 1000);
      cue = "Hold and breathe";
      break;
    case "timed":
      big = clockText(step.sec - elapsedMs / 1000);
      break;
    case "rest":
      big = clockText(step.sec - elapsedMs / 1000);
      cue = step.label;
      break;
    case "breath": {
      const b = breathAt(step, elapsedMs);
      big = clockText(b.phase.sec - b.within);
      cue = b.phase.cue;
      break;
    }
  }
  return (
    <div className="flex h-[118px] flex-col items-center justify-start gap-1.5">
      <span className="h-[60px] text-6xl font-semibold leading-none tabular-nums">{big}</span>
      <span aria-live="polite" className="h-6 text-base font-medium text-[var(--breather)]">
        {cue}
      </span>
      <span className="h-5 text-sm text-muted-foreground">{side}</span>
    </div>
  );
}

const BREATH_SMALL = 0.5;

function breathAt(step: Extract<Step, { type: "breath" }>, elapsedMs: number) {
  const cycleSec = step.pattern.reduce((sum, p) => sum + p.sec, 0);
  const t = elapsedMs / 1000;
  const cycleIndex = Math.min(step.cycles - 1, Math.floor(t / cycleSec));
  let within = t - cycleIndex * cycleSec;
  let phaseIndex = 0;
  while (phaseIndex < step.pattern.length - 1 && within >= step.pattern[phaseIndex]!.sec) {
    within -= step.pattern[phaseIndex]!.sec;
    phaseIndex++;
  }
  const phase = step.pattern[phaseIndex]!;
  // The size the circle holds at: full after breathing in, small after breathing out.
  const lastMove = step.pattern
    .slice(0, phaseIndex + 1)
    .reverse()
    .find((p) => p.cue !== "Hold");
  return { cycleIndex, phaseIndex, within, phase, restingScale: lastMove?.cue === "Breathe in" ? 1 : BREATH_SMALL };
}

/** The box-breathing visual: a circle that grows and shrinks with the breath. */
function BreathCircle({ step, elapsedMs, reducedMotion }: { step: Step; elapsedMs: number; reducedMotion: boolean }) {
  const breath = step.type === "breath" ? breathAt(step, elapsedMs) : null;
  const circle = useRef<HTMLDivElement>(null);
  const phaseKey = breath === null ? "none" : `${breath.cycleIndex}:${breath.phaseIndex}`;
  const withinRef = useRef(0);
  withinRef.current = breath?.within ?? 0;
  const cue = breath?.phase.cue;
  const sec = breath?.phase.sec ?? 0;
  useEffect(() => {
    const el = circle.current;
    if (el === null || reducedMotion || cue === undefined || cue === "Hold" || typeof el.animate !== "function") return;
    const [from, to] = cue === "Breathe in" ? [BREATH_SMALL, 1] : [1, BREATH_SMALL];
    // Start part-way through when resuming mid-phase.
    const animation = el.animate([{ transform: `scale(${from})` }, { transform: `scale(${to})` }], {
      duration: sec * 1000,
      delay: -withinRef.current * 1000,
      easing: "ease-in-out",
      fill: "forwards",
    });
    return () => animation.cancel();
  }, [phaseKey, reducedMotion, cue, sec]);
  const scale = breath === null ? BREATH_SMALL : reducedMotion ? 0.8 : breath.restingScale;
  return (
    <div className="relative aspect-square h-[85%]">
      <div className="absolute inset-0 rounded-full border-2 border-dashed border-[var(--breather)]/40" aria-hidden="true" />
      <div
        ref={circle}
        aria-hidden="true"
        className="absolute inset-0 rounded-full bg-[var(--breather)]/30"
        style={{ transform: `scale(${scale})` }}
      />
    </div>
  );
}
