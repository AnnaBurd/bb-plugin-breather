// The suggestion: a calm, centered invitation showing the one activity
// you'd do. Two choices only; it fades away on its own.
import { useEffect } from "react";
import { type Activity, durationText, estimateSeconds } from "../core/activities.ts";
import { type InvitationFacts, invitationText } from "../core/copy.ts";
import { figureFor } from "../core/figures.ts";
import { Button } from "@/components/ui/button";
import { PreviewFigure } from "./Figure.tsx";
import { Stage, usePrefersReducedMotion } from "./ui.tsx";

export function Invitation({
  activity,
  facts,
  expiresAt,
  onAccept,
  onDismiss,
  onExpire,
}: {
  activity: Activity;
  facts: InvitationFacts;
  expiresAt: number;
  onAccept: () => void;
  onDismiss: () => void;
  onExpire: () => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(onExpire, Math.max(0, expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expiresAt, onExpire]);
  const reducedMotion = usePrefersReducedMotion();
  const spec = figureFor(activity.id);
  const text = invitationText(facts);

  return (
    <div className="flex flex-col items-center gap-5 p-6 text-center">
      <Stage className="h-44 w-full">
        {spec === undefined ? (
          <div className="size-24 rounded-full bg-[var(--breather)]/30 motion-safe:animate-pulse" aria-hidden="true" />
        ) : (
          <PreviewFigure spec={spec} reducedMotion={reducedMotion} label={activity.title} className="h-full w-auto max-w-full" />
        )}
      </Stage>
      <div className="flex flex-col items-center gap-1.5">
        <h2 className="flex min-h-14 items-center text-balance text-xl font-semibold leading-snug">{text}</h2>
      </div>
      <p className="text-sm text-balance">
        <span className="font-medium">{activity.title}</span>
        <span className="text-muted-foreground">, about {durationText(estimateSeconds(activity))}</span>
      </p>
      <div className="flex w-full flex-col gap-1">
        <Button size="lg" className="w-full" onClick={onAccept}>
          Start
        </Button>
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onDismiss}>
          Not now
        </Button>
      </div>
    </div>
  );
}
