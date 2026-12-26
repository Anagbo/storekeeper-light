import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// ITEM 29 / contract rule BUTTON ORDER ON SAVED AS CREDIT (31, decided 14 Dec 2026): top to bottom,
// Send receipt, Copy receipt, + Add phone number (only without a phone), See {Name}’s details, Done.
// The offline line sits directly under Send receipt and above Copy receipt. Both screens that share the
// stack (Add debt → saved, Sell → Owe → saved) at 340, 393 and 1280px; the page order is also the focus
// order (no tabindex), so the DOM order must equal the visual order. Real Edge, real layout.

// Measured at the end of the scroll: on the phone Done is pinned (26 Dec 2026), so only there does every button
// that scrolls stand above it.
const MEASURE = `(() => {
  const area = document.querySelector("[data-page-area]");
  area.scrollTop = area.scrollHeight;
  const wanted = /^(Send receipt|Copy receipt|\\+ Add phone number|See .+details|Done)$/;
  const buttons = [...document.querySelectorAll("main button, main a[href]")]
    .filter((el) => el.offsetParent)
    .map((el) => ({ el, text: el.textContent.replace(/\\s+/g, " ").trim() }))
    .filter((item) => wanted.test(item.text))
    .map(({ el, text }) => { const r = el.getBoundingClientRect(); return { text, top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; });
  const line = document.querySelector("[data-receipt-offline]");
  const lr = line ? line.getBoundingClientRect() : null;
  return { buttons, line: lr ? { top: lr.top, bottom: lr.bottom, left: lr.left, right: lr.right } : null, innerWidth, scrollWidth: document.documentElement.scrollWidth };
})()`;

const ADD_DEBT = ["^Owed$", "Add debt$", "^[AK]?Amoto", "^Next", "^1$", "^0$", "type:Rice", "^Next", "^Save · "];
const SELL_OWE = ["sell:amount", "^5$", "^Owe$", "^[AK]?Amoto", "^Next", "^Save · "];
const VISITS = [
  { name: "Add debt", steps: ADD_DEBT },
  { name: "Sell → Owe", steps: SELL_OWE }
];

function checkOrder(m, label, { phone, offline, wide }) {
  const names = m.buttons.map((b) => b.text);
  const expected = ["Send receipt", "Copy receipt", ...(phone ? [] : ["+ Add phone number"]), "See Amoto’s details", "Done"];
  assert.deepEqual(names, expected, `${label}: the buttons in page (and focus) order`);
  // Visual order follows the page order: each button starts below the previous one, or beside it (the wide grid's
  // Send | Copy and + Add phone number | See details).
  for (let i = 1; i < m.buttons.length; i += 1) {
    const prev = m.buttons[i - 1];
    const cur = m.buttons[i];
    const below = cur.top >= prev.bottom - 0.5;
    // WIDE BUTTON GRID: See details stands beside + Add phone number; Done has its own row.
    const pair = i === 1 || prev.text === "+ Add phone number";
    const beside = wide && pair && Math.abs((cur.top + cur.bottom) - (prev.top + prev.bottom)) < 2 && cur.left >= prev.right - 0.5;
    assert.ok(wide && pair ? beside : below, `${label}: "${cur.text}" is ${wide && pair ? "beside" : "below"} "${prev.text}"`);
  }
  for (const b of m.buttons) assert.ok(b.height >= 47.5, `${label}: "${b.text}" is 48px or more (${b.height})`);
  assert.ok(m.scrollWidth <= m.innerWidth, `${label}: nothing overflows`);
  const [send, copy] = m.buttons;
  if (offline) {
    assert.ok(m.line, `${label}: the offline line shows`);
    assert.ok(m.line.top >= send.bottom - 0.5, `${label}: the offline line is under Send receipt`);
    assert.ok(m.line.top - send.bottom <= 12, `${label}: the offline line is directly under Send receipt (${m.line.top - send.bottom}px)`);
    assert.ok(m.line.bottom <= copy.top + 0.5 || wide, `${label}: the offline line is above Copy receipt`);
  } else assert.equal(m.line, null, `${label}: no offline line online`);
}

async function setOffline(app, offline) {
  await app.send("Network.enable");
  await app.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await app.evaluate(`window.dispatchEvent(new Event(${JSON.stringify(offline ? "offline" : "online")})), true`);
}

test("Saved as credit: Send receipt, Copy receipt, + Add phone number, See details, Done (340/393/1280px, phone or not, online and offline)", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [340, 393, 1280]) {
      const wide = width >= 1000;
      for (const visit of VISITS) {
        for (const phone of [false, true]) {
          for (const offline of [false, true]) {
            const label = `${visit.name}, ${phone ? "with" : "no"} phone, ${offline ? "offline" : "online"}, ${width}px`;
            await setOffline(app, false);
            await app.open(phone ? "withPhone" : "base", width, 800);
            await app.steps(visit.steps);
            await app.shows("See Amoto’s details");
            if (offline) {
              await setOffline(app, true);
              await waitFor(() => app.evaluate(`!!document.querySelector("[data-receipt-offline]")`), "the offline line");
            }
            await sleep(200);
            checkOrder(await app.evaluate(MEASURE), label, { phone, offline, wide });
          }
        }
      }
    }
    await setOffline(app, false);
  });
});

test("Saved as credit with the receipts flag off: See details, then Done (340px and 1280px)", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: { ...ENV, VITE_ENABLE_POS_RECEIPTS: "false" } }, async (app) => {
    for (const width of [340, 1280]) {
      for (const visit of VISITS) {
        const label = `${visit.name}, flag off, ${width}px`;
        await app.open("base", width, 800);
        await app.steps(visit.steps);
        await app.shows("See Amoto’s details");
        await sleep(200);
        const m = await app.evaluate(MEASURE);
        assert.deepEqual(m.buttons.map((b) => b.text), ["See Amoto’s details", "Done"], `${label}: only See details and Done`);
        // WIDE BUTTON GRID: on wide too Done has its own row.
        const [details, done] = m.buttons;
        assert.ok(done.top >= details.bottom - 0.5, `${label}: Done is below See details`);
      }
    }
  });
});
