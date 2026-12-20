import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, setLiveQuery } from "./helpers/renderJsx.js";
import { screenHeader } from "./helpers/screenHeader.js";

globalThis.HTMLElement ??= class {};
setLiveQuery(() => undefined);

// rules_global.screen_hierarchy, roll-out batch 6: My plan and its payment screens draw the shared header with
// today's words. The two results have no Back. Centring is checked in Edge.
const SCREENS = [
  ["MyPlan", {}, "My plan", true],
  ["PlanPayMethod", {}, "Pay for my plan", true],
  ["PlanPayCash", {}, "Pay cash", true],
  ["PlanPayMoMo", {}, "Send to StoreKeeper", true],
  ["PlanPayPhone", {}, "Phone request", true],
  ["PlanPaymentResult", { state: "waiting" }, "Waiting to confirm", false],
  ["PlanPaymentResult", { state: "confirmed" }, "Plan paid", false]
];

for (const [name, params, title, hasBack] of SCREENS) {
  test(`${name}: the shared header "${title}", ${hasBack ? "Back by its name, no word" : "no Back in it"}`, async () => {
    const screens = await loadJsx("src/pos/PlanScreens.jsx");
    let backs = 0;
    const view = render({ type: screens[name], props: { params, onBack: () => { backs += 1; }, onNavigate() {} } });
    const header = screenHeader(view.tree);
    assert.equal(header.title, title);
    assert.equal(Boolean(header.back), hasBack);
    if (!hasBack) return;
    header.back.props.onClick();
    assert.equal(backs, 1, "the same Back handler");
  });
}
