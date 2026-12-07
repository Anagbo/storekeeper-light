import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, test } from "node:test";
import { db } from "../src/db/db.js";
import { saveReceivingNumber } from "../src/pos/momoConfig.js";
import { flushEffects, loadJsx, render, textOf } from "./helpers/renderJsx.js";

// C3 sweeps: phone numbers on screen go through formatPhoneForDisplay.

after(async () => {
  db.close();
  await db.delete();
});

const posDirectory = new URL("../src/pos/", import.meta.url);
const screens = readdirSync(posDirectory)
  .filter((name) => name.endsWith(".jsx"))
  .map((name) => ({ name, source: readFileSync(new URL(name, posDirectory), "utf8") }));

// A stored number written straight into JSX text: ">{x.phone}", "to {phone || …}", "{config.receivingNumber}".
// Props (value={phone}), calls (formatPhoneForDisplay(phone)) and destructuring do not match.
const RAW_IN_TEXT = /(?:>|[A-Za-z’:·] |^\s*)\{\s*(?:\w+\??\.)*(?:phone|number|\w+Phone|\w+Number)\s*(?:\}(?!\s*=)|\|\||\?\?)/gm;

test("no screen writes a raw stored phone number into its text", () => {
  const offenders = screens.flatMap(({ name, source }) => (source.replace(/^import .*$/gm, "").match(RAW_IN_TEXT) ?? []).map((found) => `${name}: ${found.trim()}`));
  assert.deepEqual(offenders, []);
});

test("the scan catches the raw forms it is there for", () => {
  for (const raw of ["<p>{person.phone}</p>", "request to {phone || \"x\"}", "<p>{config.receivingNumber || \"x\"}</p>"]) {
    assert.ok(raw.match(RAW_IN_TEXT), raw);
  }
});

async function screenText(component, props, env = {}, file = "src/pos/MoMoScreens.jsx") {
  const module = await loadJsx(file, env);
  const view = render({ type: module[component], props });
  if (component !== "MoMoWaiting") {
    flushEffects(view);
    await new Promise((resolve) => setTimeout(resolve, 80));
    view.rerender();
  }
  return textOf(view.tree);
}

function assertGrouped(text, raw) {
  assert.ok(text.includes("024 412 3456"), text);
  assert.ok(!text.includes(raw), `the raw number ${raw} is on screen`);
}

test("62: My MoMo number is grouped like the shop country's example", async () => {
  await saveReceivingNumber({ enabled: true, number: "0244123456", network: "MTN" });
  const text = await screenText("MoMoDirect", { params: { amountPesewas: 500 }, onBack() {}, onConfirm() {} });
  assertGrouped(text, "0244123456");
});

test("Waiting for customer: the number is grouped, not shown as typed", async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  const text = await screenText("MoMoWaiting", { params: { phone: "+233244123456", amountPesewas: 500 }, onCancel() {} });
  assertGrouped(text, "+233244123456");
});

test("Send to StoreKeeper: the receiving number is grouped", async () => {
  const text = await screenText("PlanPayMoMo", { onBack() {}, onNavigate() {} }, { VITE_STOREKEEPER_RECEIVING_NUMBER: "+233244123456" }, "src/pos/PlanScreens.jsx");
  assertGrouped(text, "+233244123456");
});
