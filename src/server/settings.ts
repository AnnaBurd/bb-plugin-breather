// Breather's settings (Settings → Plugins → Breather) and how the coach
// reads them.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Sensitivity } from "../core/nudge.ts";
import type { ActivityStyle, PostureSetting } from "../core/routine.ts";
import type { CoachSettings } from "./coach.ts";

export function defineSettings(bb: BbPluginApi) {
  return bb.settings.define({
    nudgesEnabled: {
      type: "boolean",
      label: "Suggest breaks",
      description: "Suggest a short break when you keep checking threads that are all busy.",
      default: true,
    },
    sensitivity: {
      type: "select",
      label: "Sensitivity",
      description: "How much thread-checking it takes before Breather suggests a break.",
      options: ["low", "normal", "high"],
      experimental_optionLabels: { low: "Low (only obvious loops)", normal: "Normal", high: "High (suggest sooner)" },
      default: "normal",
    },
    minQuietMinutes: {
      type: "number",
      label: "Minimum quiet time (minutes)",
      description: "Only suggest a break when no thread is expected to need you for at least this long.",
      default: 3,
    },
    cooldownMinutes: {
      type: "number",
      label: "Minutes between suggestions",
      description: "Doubled after three suggestions in a row are dismissed.",
      default: 25,
    },
    dailyCap: {
      type: "number",
      label: "Most suggestions per day",
      default: 6,
    },
    activityStyle: {
      type: "select",
      label: "Break style",
      options: ["mixed", "move", "calm"],
      experimental_optionLabels: {
        mixed: "Mixed: any activity",
        move: "Move: desk exercises and stretches",
        calm: "Calm: breathing, eye rest, water, a walk",
      },
      default: "mixed",
    },
    posture: {
      type: "select",
      label: "Exercises",
      options: ["any", "seated"],
      experimental_optionLabels: { any: "Seated and standing", seated: "Seated only" },
      default: "any",
    },
    countingMode: {
      type: "select",
      label: "Rep counting",
      options: ["auto", "manual"],
      experimental_optionLabels: { auto: "Auto-pace (counts on a tempo)", manual: "Manual (tap or Space per rep)" },
      default: "auto",
    },
    retainDays: {
      type: "number",
      label: "Keep history for (days)",
      description: "Visits, turn timings, suggestions and breaks older than this are deleted once a day.",
      default: 30,
    },
  });
}

export type BreatherSettings = Awaited<ReturnType<ReturnType<typeof defineSettings>["get"]>>;

export function coachSettings(values: BreatherSettings): CoachSettings {
  return {
    nudgesEnabled: values.nudgesEnabled,
    sensitivity: values.sensitivity as Sensitivity,
    minQuietMinutes: values.minQuietMinutes,
    cooldownMinutes: values.cooldownMinutes,
    dailyCap: values.dailyCap,
    activityStyle: values.activityStyle as ActivityStyle,
    posture: values.posture as PostureSetting,
  };
}
