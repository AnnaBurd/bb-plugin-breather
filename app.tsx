// bb-plugin-breather — frontend entry.
//
// Two app-wide overlays per window:
// - Tracker (invisible): reports focus, presence and the live thread list.
// - BreatherUI: shows break suggestions and plays breaks.
// Plus palette commands to take a break on demand.
import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { BreatherUI } from "./src/app/BreatherUI.tsx";
import { requestBreak } from "./src/app/identity.ts";
import { Tracker } from "./src/app/Tracker.tsx";

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({ id: "tracker", component: Tracker });
  app.slots.experimental_appOverlay({ id: "breather", component: BreatherUI });

  app.commands.register({
    id: "take-break",
    title: "Breather: Take a breather",
    run: () => {
      requestBreak("surprise");
    },
  });
  app.commands.register({
    id: "take-calm-break",
    title: "Breather: Calm break (breathing, eyes, water)",
    run: () => {
      requestBreak("calm");
    },
  });
  app.commands.register({
    id: "take-move-break",
    title: "Breather: Desk exercise break",
    run: () => {
      requestBreak("move");
    },
  });
});
