// The suggestion itself: gentle, factual, never blocking.
import { useEffect } from "react";
import type { NudgePayload } from "../shared/schemas.ts";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { FloatingPanel, minutesText } from "./ui.tsx";

export function NudgeCard({
  nudge,
  onAccept,
  onDismiss,
  onSnooze,
  onExpire,
}: {
  nudge: NudgePayload;
  onAccept: () => void;
  onDismiss: () => void;
  onSnooze: () => void;
  onExpire: () => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(onExpire, Math.max(0, nudge.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [nudge.expiresAt, onExpire]);

  const busy =
    nudge.runningCount === 1
      ? "Your running thread is busy"
      : `All ${nudge.runningCount} running threads are busy`;

  return (
    <FloatingPanel label="Take a breather?" className="p-4">
      <div className="flex items-start gap-3">
        <Icon name="Wind" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-sm font-semibold">Take a breather?</p>
          <p className="text-sm text-muted-foreground">
            {busy}, and the next one likely needs you in about {minutesText(nudge.untilMs)}. You've
            looked in on threads {nudge.checks} times in the last 10 minutes.
          </p>
          <p className="text-sm text-muted-foreground">
            A {nudge.breakMinutes}-minute break fits. Breather will call you back if a thread needs you.
          </p>
          <div className="mt-1 flex flex-wrap gap-2">
            <Button size="sm" autoFocus onClick={onAccept}>
              Start break
            </Button>
            <Button size="sm" variant="ghost" onClick={onDismiss}>
              Not now
            </Button>
            <Button size="sm" variant="ghost" onClick={onSnooze}>
              Snooze 1 h
            </Button>
          </div>
        </div>
      </div>
    </FloatingPanel>
  );
}
