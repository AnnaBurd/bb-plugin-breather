// Plays a break: one activity, step by step, with a picture of the movement
// and a rep counter (auto-pace or manual), holds, sides, sets, rests and box
// breathing. "Another one" adds a fresh activity at the end. Calls onFinish
// once with what actually ran.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type Activity,
  planSteps,
  type Step,
  stepSeconds,
} from "../core/activities.ts";
import { figureFor } from "../core/figures.ts";
import { type ActivityStyle, isCalm, pickActivity, type PostureSetting } from "../core/routine.ts";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { Figure } from "./Figure.tsx";
import { clockText, Ring, useNow, usePrefersReducedMotion } from "./ui.tsx";

export type BreakItemResult = {
  activityId: string;
  completed: boolean;
  skipped: boolean;
  repsDone: number | null;
};

export type Callback = { threadId: string; title: string };

const GET_READY: Step = { type: "rest", sec: 4, label: "Get ready" };

function stepsFor(activity: Activity): Step[] {
  return [GET_READY, ...planSteps(activity)];
}

function hasReps(activity: Activity): boolean {
  return activity.mode === "reps";
}

type PlayerState = {
  routine: Activity[];
  index: number;
  stepIndex: number;
  stepStartedAt: number;
  pausedAt: number | null;
  pausedTotal: number;
  manualReps: number;
  repsAccum: number;
  results: BreakItemResult[];
  done: boolean;
};

function startState(routine: Activity[]): PlayerState {
  return {
    routine,
    index: 0,
    stepIndex: 0,
    stepStartedAt: Date.now(),
    pausedAt: null,
    pausedTotal: 0,
    manualReps: 0,
    repsAccum: 0,
    results: [],
    done: false,
  };
}

function finishActivity(s: PlayerState, result: Omit<BreakItemResult, "activityId">): PlayerState {
  const activity = s.routine[s.index]!;
  const results = [...s.results, { activityId: activity.id, ...result }];
  if (s.index + 1 < s.routine.length) {
    return {
      ...s,
      index: s.index + 1,
      stepIndex: 0,
      stepStartedAt: Date.now(),
      pausedAt: null,
      pausedTotal: 0,
      manualReps: 0,
      repsAccum: 0,
      results,
    };
  }
  return { ...s, results, done: true, pausedAt: null };
}

function isStepComplete(step: Step, elapsedMs: number, auto: boolean, manualReps: number): boolean {
  if (step.type === "reps" && !auto) return manualReps >= step.reps;
  return elapsedMs >= stepSeconds(step) * 1000;
}

export function BreakPlayer({
  routine: initialRoutine,
  style,
  posture,
  defaultAuto,
  callback,
  onFinish,
  onOpenCallback,
}: {
  routine: Activity[];
  style: ActivityStyle;
  posture: PostureSetting;
  defaultAuto: boolean;
  callback: Callback | null;
  onFinish: (endedBy: "completed" | "user", items: BreakItemResult[]) => void;
  onOpenCallback: (items: BreakItemResult[]) => void;
}) {
  const [state, setState] = useState(() => startState(initialRoutine));
  const [auto, setAuto] = useState(defaultAuto);
  const autoRef = useRef(auto);
  autoRef.current = auto;
  const reducedMotion = usePrefersReducedMotion();
  const now = useNow(100, !state.done && state.pausedAt === null);

  const activity = state.routine[state.index]!;
  const steps = stepsFor(activity);
  const step = steps[state.stepIndex]!;
  const elapsedMs = Math.max(0, (state.pausedAt ?? now) - state.stepStartedAt - state.pausedTotal);

  const nextStep = useCallback(() => {
    setState((s) => {
      if (s.done) return s;
      const current = s.routine[s.index]!;
      const currentSteps = stepsFor(current);
      const currentStep = currentSteps[s.stepIndex]!;
      const repsAccum =
        s.repsAccum +
        (currentStep.type === "reps" ? (autoRef.current ? currentStep.reps : s.manualReps) : 0);
      if (s.stepIndex + 1 < currentSteps.length) {
        return {
          ...s,
          stepIndex: s.stepIndex + 1,
          stepStartedAt: Date.now(),
          pausedTotal: 0,
          manualReps: 0,
          repsAccum,
        };
      }
      return finishActivity({ ...s, repsAccum }, {
        completed: true,
        skipped: false,
        repsDone: hasReps(current) ? repsAccum : null,
      });
    });
  }, []);

  // Advance when the step is over.
  useEffect(() => {
    if (state.done || state.pausedAt !== null) return;
    if (isStepComplete(step, elapsedMs, auto, state.manualReps)) nextStep();
  }, [now, state.done, state.pausedAt, state.manualReps, step, elapsedMs, auto, nextStep]);

  const results = (): BreakItemResult[] =>
    state.done
      ? state.results
      : [
          ...state.results,
          {
            activityId: activity.id,
            completed: false,
            skipped: false,
            repsDone: hasReps(activity) ? state.repsAccum : null,
          },
        ];

  const togglePause = () =>
    setState((s) =>
      s.pausedAt === null
        ? { ...s, pausedAt: Date.now() }
        : { ...s, pausedTotal: s.pausedTotal + (Date.now() - s.pausedAt), pausedAt: null },
    );
  const skip = () =>
    setState((s) =>
      finishActivity(s, {
        completed: false,
        skipped: true,
        repsDone: hasReps(s.routine[s.index]!) ? s.repsAccum : null,
      }),
    );
  const fresh = { stepIndex: 0, pausedAt: null, pausedTotal: 0, manualReps: 0, repsAccum: 0 };
  /** Swap the current activity for another of the same family (calm or moving). */
  const swap = () =>
    setState((s) => {
      const current = s.routine[s.index]!;
      const ids = s.routine.map((a) => a.id);
      const replacement = pickActivity({
        style: isCalm(current) ? "calm" : "move",
        posture,
        recentIds: ids,
        recentAreas: [current.area],
        exclude: ids,
      });
      if (replacement.id === current.id) return s;
      const routine = [...s.routine];
      routine[s.index] = replacement;
      return { ...s, ...fresh, routine, stepStartedAt: Date.now() };
    });
  /** After the summary: one more activity, different from what ran. */
  const another = () =>
    setState((s) => {
      const ids = s.routine.map((a) => a.id);
      const next = pickActivity({
        style,
        posture,
        recentIds: [...ids].reverse(),
        recentAreas: s.routine.map((a) => a.area).reverse(),
        exclude: ids,
      });
      return { ...s, ...fresh, routine: [...s.routine, next], index: s.routine.length, stepStartedAt: Date.now(), done: false };
    });
  const repDone = () => setState((s) => ({ ...s, manualReps: s.manualReps + 1 }));

  const paused = state.pausedAt !== null;
  const end = () => onFinish(state.done ? "completed" : "user", results());
  const endRef = useRef(end);
  endRef.current = end;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      endRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const spec = figureFor(activity.id);
  const stepView = (
    <StepView
      step={step}
      elapsedMs={elapsedMs}
      auto={auto}
      manualReps={state.manualReps}
      reducedMotion={reducedMotion}
      paused={paused}
    />
  );

  return (
    <div className="flex flex-col gap-4 p-5 sm:p-6">
      <header className="flex items-center gap-2">
        <Icon name="Wind" className="size-4 text-muted-foreground" />
        <span className="text-sm font-medium">Breather</span>
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto size-8 text-muted-foreground"
          aria-label="End break (Escape)"
          onClick={end}
        >
          <Icon name="X" className="size-4" />
        </Button>
      </header>

      {callback === null ? null : (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-border bg-secondary p-3 text-sm">
          <span>
            <span className="font-medium">{callback.title}</span> needs you.
          </span>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => onOpenCallback(results())}>
              Open thread
            </Button>
            <Button size="sm" variant="ghost" onClick={end}>
              End break
            </Button>
          </div>
        </div>
      )}

      {state.done ? (
        <Summary
          routine={state.routine}
          results={state.results}
          onDone={() => onFinish("completed", state.results)}
          onAnother={state.routine.length < 12 ? another : null}
        />
      ) : (
        <>
          <div className="grid items-center gap-6 sm:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <div className="flex items-center justify-center rounded-lg bg-secondary/40 p-2">
              {spec === undefined ? (
                <div className="py-4">{stepView}</div>
              ) : (
                <Figure
                  key={`${activity.id}:${state.stepIndex}`}
                  spec={spec}
                  step={step}
                  startedAt={state.stepStartedAt + state.pausedTotal}
                  frozenAtMs={paused ? elapsedMs : null}
                  reducedMotion={reducedMotion}
                  label={`Illustration: ${activity.title}`}
                  className="max-w-[360px]"
                />
              )}
            </div>
            <div className="flex flex-col gap-3">
              <div>
                <h2 className="text-xl font-semibold leading-tight">{activity.title}</h2>
                <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                  {activity.instructions.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                {activity.caution === undefined ? null : (
                  <p className="mt-2 text-xs text-muted-foreground">⚠ {activity.caution}</p>
                )}
              </div>
              {spec === undefined ? null : stepView}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {step.type === "reps" && !auto ? (
              <Button autoFocus onClick={repDone} disabled={paused}>
                Rep done
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={togglePause}>
              <Icon name={paused ? "Play" : "Pause"} className="size-4" />
              {paused ? "Resume" : "Pause"}
            </Button>
            <Button variant="ghost" size="sm" onClick={swap} aria-label="Swap for another activity">
              <Icon name="Shuffle" className="size-4" />
              Swap
            </Button>
            <Button variant="ghost" size="sm" onClick={skip}>
              Skip
            </Button>
            {hasReps(activity) ? (
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto text-xs text-muted-foreground"
                aria-pressed={auto}
                onClick={() => setAuto((a) => !a)}
                aria-label={auto ? "Counting on a tempo. Switch to counting by hand." : "Counting by hand. Switch to auto-pace."}
              >
                {auto ? "Auto-pace" : "Manual"}
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            Move gently and stop if anything hurts. Not medical advice.
          </p>
        </>
      )}
    </div>
  );
}

function StepView({
  step,
  elapsedMs,
  auto,
  manualReps,
  reducedMotion,
  paused,
}: {
  step: Step;
  elapsedMs: number;
  auto: boolean;
  manualReps: number;
  reducedMotion: boolean;
  paused: boolean;
}) {
  const sideLabel =
    "side" in step && step.side !== undefined ? (step.side === "left" ? "Left side" : "Right side") : null;
  const setLabel = "sets" in step && step.sets > 1 ? `Set ${step.set} of ${step.sets}` : null;
  const meta = [sideLabel, setLabel].filter((x) => x !== null).join(" · ");

  let body;
  switch (step.type) {
    case "reps": {
      const periodMs = (step.tempo.up + step.tempo.down) * 1000;
      const within = elapsedMs % periodMs;
      const cue = within < step.tempo.up * 1000 ? step.tempo.upCue : step.tempo.downCue;
      const count = auto ? Math.min(step.reps, Math.floor(elapsedMs / periodMs) + 1) : manualReps;
      const progress = auto ? within / periodMs : manualReps / step.reps;
      body = (
        <Ring progress={progress}>
          <span className="text-5xl font-semibold tabular-nums">
            {count}
            <span className="text-lg text-muted-foreground">/{step.reps}</span>
          </span>
          <span aria-live="polite" className="mt-1 text-sm text-muted-foreground">
            {cue}
          </span>
        </Ring>
      );
      break;
    }
    case "hold":
    case "timed":
    case "rest": {
      const totalMs = step.sec * 1000;
      const label = step.type === "hold" ? "Hold" : step.type === "rest" ? step.label : "";
      body = (
        <Ring progress={elapsedMs / totalMs}>
          <span className="text-5xl font-semibold tabular-nums">{clockText(step.sec - elapsedMs / 1000)}</span>
          {label === "" ? null : (
            <span aria-live="polite" className="mt-1 text-sm text-muted-foreground">
              {label}
            </span>
          )}
        </Ring>
      );
      break;
    }
    case "breath": {
      body = <Breath step={step} elapsedMs={elapsedMs} reducedMotion={reducedMotion || paused} />;
      break;
    }
  }

  return (
    <div className="flex flex-col items-center gap-1 py-1">
      {meta === "" ? null : <span className="text-xs font-medium text-muted-foreground">{meta}</span>}
      {body}
    </div>
  );
}

const BREATH_SMALL = 0.55;

function Breath({
  step,
  elapsedMs,
  reducedMotion,
}: {
  step: Extract<Step, { type: "breath" }>;
  elapsedMs: number;
  reducedMotion: boolean;
}) {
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
  // Size the circle holds at: full after breathing in, small after breathing out.
  const lastMove = step.pattern
    .slice(0, phaseIndex + 1)
    .reverse()
    .find((p) => p.cue !== "Hold");
  const restingScale = lastMove?.cue === "Breathe in" ? 1 : BREATH_SMALL;

  const circle = useRef<HTMLDivElement>(null);
  const phaseKey = `${cycleIndex}:${phaseIndex}`;
  const withinRef = useRef(within);
  withinRef.current = within;
  useEffect(() => {
    const el = circle.current;
    if (el === null || reducedMotion || phase.cue === "Hold" || typeof el.animate !== "function") return;
    const [from, to] = phase.cue === "Breathe in" ? [BREATH_SMALL, 1] : [1, BREATH_SMALL];
    // Start part-way through when resuming mid-phase.
    const animation = el.animate(
      [{ transform: `scale(${from})` }, { transform: `scale(${to})` }],
      { duration: phase.sec * 1000, delay: -withinRef.current * 1000, easing: "ease-in-out", fill: "forwards" },
    );
    return () => animation.cancel();
  }, [phaseKey, reducedMotion, phase.cue, phase.sec]);

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative flex size-[200px] items-center justify-center">
        <div
          ref={circle}
          aria-hidden="true"
          className="absolute inset-0 rounded-full bg-secondary"
          style={{ transform: `scale(${reducedMotion ? 1 : restingScale})` }}
        />
        <div className="relative flex flex-col items-center">
          <span aria-live="polite" className="text-base font-medium">
            {phase.cue}
          </span>
          <span className="text-2xl font-semibold tabular-nums">{clockText(phase.sec - within)}</span>
        </div>
      </div>
      <span className="text-xs text-muted-foreground">
        Breath {cycleIndex + 1} of {step.cycles}
      </span>
    </div>
  );
}

function Summary({
  routine,
  results,
  onDone,
  onAnother,
}: {
  routine: Activity[];
  results: BreakItemResult[];
  onDone: () => void;
  onAnother: (() => void) | null;
}) {
  const titles = new Map(routine.map((a) => [a.id, a.title]));
  return (
    <div className="flex flex-col gap-3">
      <p className="text-base font-semibold">Nice, that's a breather.</p>
      <ul className="space-y-1 text-sm">
        {results.map((r, i) => (
          <li key={`${r.activityId}-${i}`} className="flex items-center gap-2">
            <Icon
              name={r.completed ? "Check" : "Minus"}
              className={cn("size-4", r.completed ? "text-foreground" : "text-muted-foreground")}
            />
            <span className={cn(!r.completed && "text-muted-foreground")}>{titles.get(r.activityId) ?? r.activityId}</span>
            <span className="ml-auto text-xs text-muted-foreground">
              {r.skipped ? "skipped" : r.repsDone !== null && r.repsDone > 0 ? `${r.repsDone} reps` : r.completed ? "done" : ""}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button autoFocus onClick={onDone}>
          Back to work
        </Button>
        {onAnother === null ? null : (
          <Button variant="outline" onClick={onAnother}>
            <Icon name="Shuffle" className="size-4" />
            Another one
          </Button>
        )}
      </div>
    </div>
  );
}
