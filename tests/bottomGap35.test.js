import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// ITEM 35, rules_global.back_button.bottom_rule BOTTOM GAP, real Edge: with no bottom bar the pinned row sits
// at the very bottom, safe-area inset plus 12px under it (Edge has no inset, so 12px; tolerance 1px), at the
// start, the middle and the end of the scroll; nothing hides under the row at the end of the scroll; the gap
// does not change when the reason line (18, 62) grows the row upward. No PosBottomRow screen shows the
// bottom bar (routes.js showsBottomBar: only 15, 22, 25, 32), so the 8px-above-the-bar case has no screen.

const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SIZES = [[340, 640], [360, 667], [393, 852]];
const MOMO_SEEDS = { ...SEEDS, momo: `${SEEDS.base}
    await setPreference("momoReceivingNumber", "0241234567");
    await setPreference("momoReceivingNetwork", "MTN");` };
const SCREENS = [
  { name: "18 When will they pay?", steps: ["sell:amount", "^5$", "^Next · ", "^Owe$", "^Next$", "^[AK]?Amoto", "^Next"], title: "^When will", main: "^SaveOwes ", lines: 2 },
  { name: "62 Customer sends", seed: "momo", steps: ["sell:amount", "^5$", "^Next · ", "^MoMo$", "^Next$", "Customer sends to my number"], title: "^Customer sends$", main: "^Received$" },
  { name: "55 Review and pay", steps: ["sell:amount", "^5$", "^Next · "], title: "Review and charge", main: "^Done$" },
  { name: "16 Split payment", steps: ["sell:amount", "^5$", "^Next · ", "^Split payment$", "^Next$"], title: "Split payment", main: "^Done$" },
];
// layout_v2 point 8 step b (V2-3): on the phone 55 is a sheet over Sell; its pinned row is the sheet's own and its
// body is what scrolls (Sell below is inert). The same 12px rule is measured there.
const SHEET = `document.querySelector("[data-charge-sheet]")`;
const titleIs = (title) => `(() => { const sheet = ${SHEET}; const h = sheet ? sheet.querySelector("h2") : [...document.querySelectorAll("main h1")].find((el) => el.offsetParent); return !!h && new RegExp(${JSON.stringify(title)}).test(h.textContent.trim()); })()`;
const AREA = `(${SHEET}?.querySelector("[data-charge-body]") ?? document.querySelector("[data-page-area]"))`;

const MEASURE = `(() => {
  const sheet = ${SHEET};
  const row = (sheet ?? document).querySelector("[data-pos-bottom-row]");
  const area = ${AREA};
  const r = row.getBoundingClientRect(); const lowest = Math.max(...[...row.querySelectorAll("*")].map((b) => b.getBoundingClientRect().bottom));
  const reason = row.querySelector("[data-bottom-reason]");
  const content = [...(sheet ? area.children : document.querySelectorAll("main > *"))].filter((el) => !el.contains(row) && !row.contains(el) && el.offsetParent);
  const lastBottom = Math.max(0, ...content.map((el) => el.getBoundingClientRect().bottom));
  return { bottom: lowest, top: r.top, height: innerHeight, atEnd: Math.ceil(area.scrollTop + area.clientHeight) >= area.scrollHeight - 1, lastBottom, reason: Boolean(reason) };
})()`;

test("bottom gap: the pinned row sits 12px (plus the inset) above the bottom edge on 55, 16, 18 and 62", { skip: SKIP, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: MOMO_SEEDS, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      for (const [width, height] of SIZES) {
        const label = `${screen.name} ${width}x${height}`;
        await app.open(screen.seed ?? "base", width, height);
        await app.steps(screen.steps);
        await waitFor(() => app.evaluate(titleIs(screen.title)), label);
        await sleep(400);
        for (const at of ["0", "area.scrollHeight / 2", "area.scrollHeight"]) {
          await app.evaluate(`(() => { const area = ${AREA}; area.scrollTop = ${at}; return true; })()`);
          await sleep(200);
          const m = await app.evaluate(MEASURE);
          assert.ok(Math.abs(m.height - m.bottom - 12) <= 1, `${label} scrolled to ${at}: the row is 12px above the bottom edge (${m.height - m.bottom}px)`);
          if (at === "area.scrollHeight") assert.ok(m.lastBottom <= m.top + 1, `${label}: nothing hides under the row at the end (${m.lastBottom} vs ${m.top})`);
        }
      }
    }
  });
});
