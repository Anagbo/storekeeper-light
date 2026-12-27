import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { addItem, sellSeed } from "./helpers/sellBar.js";

// SLOW tier. Wiring 20 SUMMARY BUTTON ABOVE NEXT, WHILE THE SALE SHEET IS OPEN (27 Dec 2026), real Edge at 340 and
// 393px: under the open sheet there is no summary button, its 30px slot stays and Next does not move; X, the device
// back key and a tap outside bring the button back in the same frame; the last line removed leaves the empty bar.
const skip = !browser && "no browser";
const SIZES = [[340, 667], [393, 852]];
const SEEDS = { shop: sellSeed(3) };

const SHEET = `document.querySelector("[data-sale-sheet]")`;
const NAMED = `document.querySelectorAll('[aria-label="Show this sale"]')`;

const STATE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const bar = document.querySelector("[data-sell-bar]");
  const next = bar.querySelector("button[data-look=main]");
  const why = next.getAttribute("aria-describedby") && document.getElementById(next.getAttribute("aria-describedby"));
  return {
    bar: bar.getBoundingClientRect().height, slot: bar.querySelector("[data-sell-bar-line]").getBoundingClientRect().height,
    slotText: bar.querySelector("[data-sell-bar-line]").textContent, top: next.getBoundingClientRect().top, width: next.getBoundingClientRect().width,
    disabled: next.disabled, describedBy: next.getAttribute("aria-describedby"), why: why ? why.textContent : null,
    named: ${NAMED}.length, sheet: Boolean(${SHEET}), focused: document.activeElement?.getAttribute("aria-label") ?? "",
    overflow: document.documentElement.scrollWidth - innerWidth
  };
})()`;

// Marks a moment with neither the sheet nor the button on the page (seen after each change to the page).
const WATCH = `(() => { window.__gap = false;
  window.__watch?.disconnect();
  window.__watch = new MutationObserver(() => { if (!${SHEET} && !${NAMED}.length) window.__gap = true; });
  window.__watch.observe(document.body, { subtree: true, childList: true, attributes: true });
  return true; })()`;

const near = (a, b) => Math.abs(a - b) <= 1;

test("20: no summary button under the open sale sheet, and it is back when the sheet closes (340, 393)", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const report = [];
    const note = (at, state, m) => report.push(`${at} ${state}: slot ${m.slot}, bar ${m.bar}, Next top ${m.top.toFixed(1)}, width ${m.width.toFixed(1)}`);
    const read = async () => { await sleep(200); return app.evaluate(STATE); };
    const key = async (name, code) => {
      for (const type of ["keyDown", "keyUp"]) await app.send("Input.dispatchKeyEvent", { type, key: name, code: name, windowsVirtualKeyCode: code });
    };

    for (const [width, height] of SIZES) {
      const at = `${width}px`;
      const still = (m, before, what) => assert.ok(near(m.slot, 30) && near(m.bar, 100) && near(m.top, before.top) && near(m.width, before.width),
        `${at} ${what}: the 30px slot, the 100px bar and Next as before (${JSON.stringify(m)} / ${JSON.stringify(before)})`);

      await app.open("shop", width, height);
      await app.toSell();
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "20 (items)");
      const empty = await read();
      await addItem(app, "Item 01");
      const closed = await read();
      note(at, "sheet closed", closed);
      assert.equal(closed.named, 1, `${at}: the button with 1 line`);

      const open = async (what) => {
        await app.click("^Show this sale$");
        await waitFor(() => app.evaluate(`!!${SHEET}`), `${at}: the sheet before ${what}`);
        const m = await read();
        assert.equal(m.named, 0, `${at} ${what}: nothing named Show this sale under the sheet`);
        assert.equal(m.slotText, "", `${at} ${what}: the slot is empty`);
        assert.equal(m.describedBy, null, `${at} ${what}: Next points at nothing that is gone`);
        assert.ok(!m.disabled, `${at} ${what}: Next still works`);
        assert.equal(m.focused, "Close", `${at} ${what}: focus is in the sheet`);
        assert.ok(m.overflow <= 0, `${at} ${what}: nothing scrolls sideways`);
        still(m, closed, `open, before ${what}`);
        return m;
      };

      note(at, "sheet open", await open("the focus order"));
      // Tab round the page: the button is never reached.
      const reached = [];
      for (let n = 0; n < 16; n += 1) {
        await key("Tab", 9);
        reached.push(await app.evaluate(`document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent?.trim() || ""`));
      }
      assert.ok(reached.some((name) => /^Next/.test(name)) && !reached.includes("Show this sale"), `${at}: Next is in the focus order, the button is not (${reached.join(" | ")})`);
      await app.click("^Close$");
      await waitFor(() => app.evaluate(`!${SHEET}`), `${at}: closed after the Tab walk`);

      const ways = {
        X: () => app.click("^Close$"),
        "the back key": () => app.evaluate(`(history.back(), true)`),
        "a tap outside": async () => {
          assert.ok(await app.evaluate(`document.elementFromPoint(${width / 2}, 120).hasAttribute("data-sale-sheet-dim")`), `${at}: the tap is on the dimmed area`);
          for (const type of ["mousePressed", "mouseReleased"]) await app.send("Input.dispatchMouseEvent", { type, x: width / 2, y: 120, button: "left", clickCount: 1 });
        }
      };
      for (const [how, close] of Object.entries(ways)) {
        await open(how);
        await app.evaluate(WATCH);
        await close();
        await waitFor(() => app.evaluate(`!${SHEET}`), `${at}: ${how} closes the sheet`);
        const back = await read();
        assert.equal(await app.evaluate("window.__gap"), false, `${at} ${how}: the button is back in the same frame`);
        assert.equal(back.named, 1, `${at} ${how}: the button is back`);
        assert.equal(back.slotText, "1 item in this sale", `${at} ${how}: its words`);
        assert.equal(back.focused, "Show this sale", `${at} ${how}: focus back on the button`);
        still(back, closed, how);
      }

      await open("the last line");
      await app.click("^Remove Item 01$");
      await waitFor(() => app.evaluate(`!${SHEET}`), `${at}: the last line removed closes the sheet`);
      const gone = await read();
      note(at, "last line removed", gone);
      assert.equal(gone.named, 0, `${at}: the empty bar has no button`);
      assert.equal(gone.why, "Add an item to continue.", `${at}: the reason is Next's description again`);
      assert.ok(gone.disabled, `${at}: Next is off`);
      still(gone, empty, "the empty bar");
    }
    console.log(report.join("\n"));
  });
});
