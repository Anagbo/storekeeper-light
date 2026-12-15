import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// ITEM 39, rules_global.split_never_empty, in real Edge at 340px: on 55 (to 16) and on the Collect sheet 25
// (to 27), the owner's path MoMo, Split payment, Next, Back, Next opens Split with one MoMo part both times
// and Done in its normal state (enabled), never the empty screen with Done grey.

const SPLIT_STATE = `(() => {
  const visible = (el) => Boolean(el.offsetParent);
  const rows = [...document.querySelectorAll("[data-split-row]")].filter(visible).map((el) => el.getAttribute("data-split-row"));
  const done = [...document.querySelectorAll("button")].find((b) => visible(b) && b.textContent.replace(/\\s+/g, " ").trim() === "Done");
  return { rows, done: done ? { disabled: done.disabled, height: done.getBoundingClientRect().height } : null, scrollWidth: document.documentElement.scrollWidth, innerWidth };
})()`;

async function splitOpensWithMoMo(app, where) {
  const s = await waitFor(async () => {
    const m = await app.evaluate(SPLIT_STATE);
    return m.rows.length && m.done ? m : false;
  }, `${where}: Split with its part`);
  assert.deepEqual(s.rows, ["momo"], `${where}: one MoMo part`);
  assert.equal(s.done.disabled, false, `${where}: Done in its normal state`);
  assert.ok(s.done.height >= 47.5, `${where}: Done is 48px or taller`);
  assert.ok(s.scrollWidth <= s.innerWidth, `${where}: nothing overflows`);
}

async function ownerPath(app, where) {
  await app.click("^MoMo$");
  await sleep(200);
  await app.click("^Split payment$");
  await sleep(200);
  await app.click("^Next$");
  await splitOpensWithMoMo(app, `${where}, first open`);
  await app.click("^Back$");
  await app.shows("^Split payment");
  await sleep(250);
  await app.click("^Next$");
  await splitOpensWithMoMo(app, `${where}, second open`);
}

test("ITEM 39: Split never opens empty on 55 and the Collect sheet at 340px", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("base", 340, 800);
    await app.steps(["sell:amount", "Sell with items|Items, \\d+ added", "^Rice", "^Add 1", "^Next"]);
    await app.shows("^Split payment");
    await sleep(300);
    await ownerPath(app, "55 to 16");

    await app.open("base", 340, 800);
    await app.steps(["^Owed$", "^Collect from Amoto"]);
    await app.shows("^Split payment");
    await sleep(300);
    await ownerPath(app, "25 to 27");
  });
});
