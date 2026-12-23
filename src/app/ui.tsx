// Shared presentational pieces for the suggestion and the break player.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Re-render every `intervalMs` while `active`; returns the current time. */
export function useNow(intervalMs: number, active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs, active]);
  return now;
}

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  );
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (query === undefined) return;
    const onChange = () => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/**
 * Breather's one accent colour (a calm teal, readable on light and dark
 * themes) and the stage tint derived from it. Children use
 * `var(--breather)` and `var(--figure-bg)`.
 */
const THEME = {
  "--breather": "oklch(0.68 0.11 175)",
  "--figure-bg": "color-mix(in oklab, var(--breather) 9%, var(--card))",
} as CSSProperties;

/**
 * A panel centered on the window over a soft dim. Escape calls `onEscape`.
 * Clicking the dim calls `onBackdrop` when given (the suggestion) and does
 * nothing otherwise (a break), so a stray click can't end a break.
 * Focus moves to the panel itself, so keys typed elsewhere trigger nothing.
 */
export function CenteredPanel({
  children,
  label,
  width,
  onEscape,
  onBackdrop,
}: {
  children: ReactNode;
  label: string;
  width: string;
  onEscape: () => void;
  onBackdrop?: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const escape = useRef(onEscape);
  escape.current = onEscape;
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      escape.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      style={THEME}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-background/70 p-4 motion-safe:animate-in motion-safe:fade-in-0"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onBackdrop?.();
      }}
    >
      <section
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        style={{ width }}
        className="relative max-h-full max-w-full overflow-y-auto rounded-2xl border border-border bg-card text-card-foreground shadow-2xl outline-none motion-safe:animate-in motion-safe:zoom-in-95"
      >
        {children}
      </section>
    </div>
  );
}

/** The tinted area the figure (or breathing circle) stands in. */
export function Stage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("relative flex items-center justify-center overflow-hidden rounded-xl bg-[var(--figure-bg)]", className)}>
      {children}
    </div>
  );
}

export function clockText(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return s >= 60 ? `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}` : `${s}`;
}
