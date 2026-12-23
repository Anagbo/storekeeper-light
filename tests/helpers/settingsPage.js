import { flushEffects, walk } from "./renderJsx.js";

// Settings (47) draws only its title until every answer its rows show is read (sweep_30b point 25). For a test that
// renders SettingsProfitTools on its own: runs its effects, as React would, and waits until the rows are drawn.
export async function drawSettings(view) {
  flushEffects(view, { tracked: true });
  const until = Date.now() + 5_000;
  while (![...walk(view.tree)].some((node) => node.type === "h2")) {
    if (Date.now() > until) throw new Error("Settings did not draw its rows.");
    await new Promise((resolve) => setTimeout(resolve, 2));
    view.rerender();
  }
  return view;
}
