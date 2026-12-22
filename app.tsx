// bb-plugin-breather — frontend entry.
//
// Phase 1: observe only. An invisible app-wide overlay in every window reports
// focus, presence and the live thread list to the server (src/app/Tracker.tsx).
import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { Tracker } from "./src/app/Tracker.tsx";

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({ id: "tracker", component: Tracker });
});
