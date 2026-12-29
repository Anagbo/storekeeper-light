import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, setLiveQuery } from "./helpers/renderJsx.js";
import { screenHeader } from "./helpers/screenHeader.js";

globalThis.HTMLElement ??= class {};
setLiveQuery(() => undefined);

// rules_global.screen_hierarchy, roll-out batch 5: every MoMo screen draws the shared header with today's words.
// 62 (Back in the bottom row) and the wait (no Back) have no Back in it. Centring is checked in Edge.
const SCREENS = [
  ["MoMoChoice", "MoMo payment", true],
  ["MoMoDirect", "Customer sends", false],
  ["PaymentSettings", "MoMo payments", true],
  ["MoMoSetup", "Receive MoMo payments", true],
  ["MoMoPayment", "MoMo payment", true],
  ["MoMoWaiting", "Waiting for customer", false],
  ["MoMoCode", "Enter the code", true],
  ["MoMoNotCompleted", "Payment not completed", true]
];

for (const [name, title, hasBack] of SCREENS) {
  test(`${name}: the shared header "${title}", ${hasBack ? "Back by its name, no word" : "no Back in it"}`, async () => {
    const file = ["PaymentSettings", "MoMoSetup"].includes(name) ? "MoMoSettings" : ["MoMoChoice", "MoMoDirect"].includes(name) ? "MoMoScreens" : "MoMoRequestScreens";
    const screens = await loadJsx(`src/pos/${file}.jsx`);
    let backs = 0;
    const view = render({ type: screens[name], props: { params: { amountPesewas: 500 }, onBack: () => { backs += 1; }, onNavigate() {}, onReplace() {} } });
    const header = screenHeader(view.tree);
    assert.equal(header.title, title);
    assert.equal(Boolean(header.back), hasBack);
    if (!hasBack) return;
    header.back.props.onClick();
    assert.equal(backs, 1, "the same Back handler");
  });
}
