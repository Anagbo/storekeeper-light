import assert from "node:assert/strict";
import test from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { addLines, assertPanel, frames, itemName, lineCount, openSell, read, scrollLines, SEEDS, tapTile, WIDE_SIZES } from "./helpers/salePanel.js";
import { picture } from "./helpers/uploadScreen.js";
import { atEverySize } from "./helpers/uploadSizes.js";

// SLOW tier. rules_global.sell_tiles_four point 14, real Edge: what else can stand in the sale panel (the levels of a line
// unfolded, Next for MoMo and Split, the stock notice, an error, money received) is not cut off, and the keyboard goes
// through the panel as it is read. With $env:UPLOAD_PICTURES = "1" the pictures are kept too.
const skip = browser ? false : "no browser";

test("a level choice, MoMo, Split, the stock notice, an error: nothing in the panel is cut off", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    await openSell(app, "five");
    await addLines(app, 15);
    await atEverySize(app, async (size) => {
      const where = `15 lines, ${size}`;
      const tag = `document.querySelectorAll("[data-sale-line]")[7].querySelector("button[data-line-tag]")`;
      await app.evaluate(`(${tag}.click(), true)`);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-line-levels]")`), `${where}: the levels`);
      await sleep(150);
      const open = await read(app);
      assertPanel(open, `${where}, levels open`);
      const choice = await app.evaluate(`(() => { const all = document.querySelector("[data-line-levels]"), r = all.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, line: all.closest("[data-sale-line]").offsetHeight }; })()`);
      console.log(`${where}: five levels ${Math.round(choice.bottom - choice.top)}px, their line ${choice.line}px, ${Math.round(open.view.bottom - open.view.top)}px for the lines`);
      assert.ok(choice.top >= open.view.top - 0.5 && choice.bottom <= open.view.bottom + 0.5, `${where}: every level is in view ${JSON.stringify([choice, open.view])}`);
      await picture(app, `sale-levels-open-${size}`);
      await app.evaluate(`(${tag}.click(), true)`);
      await waitFor(() => app.evaluate(`!document.querySelector("[data-line-levels]")`), `${where}: folded`);

      // MoMo and Split are only chosen: the button becomes Next, in its place.
      for (const at of [1, 3]) {
        await app.evaluate(`(document.querySelectorAll('[aria-labelledby="items-how-paid"] button')[${at}].click(), true)`);
        await waitFor(() => app.evaluate(`document.querySelector("[data-sale-button] button").textContent.trim() === "Next"`), `${where}: Next`);
        assertPanel(await read(app), `${where}, payment ${at}`);
      }
      await app.evaluate(`(document.querySelectorAll('[aria-labelledby="items-how-paid"] button')[0].click(), true)`);

      // More than there is of a counted item: the notice stands in the foot, the line in view.
      await tapTile(app, itemName(1));
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-over-stock-notice]")`), `${where}: the stock notice`);
      const notice = await read(app);
      assertPanel(notice, `${where}, stock notice`);
      assert.ok(notice.seen[0], `${where}: the line of the notice is in view`);
      await picture(app, `sale-levels-notice-${size}`);
      await tapTile(app, itemName(2));
      await waitFor(() => app.evaluate(`!document.querySelector("[data-over-stock-notice]")`), `${where}: no notice`);
      // The room is there again: only the lines scroll again.
      if (size !== "1280x600") assert.equal((await read(app)).whole, false, `${where}: back after the notice`);
    }, WIDE_SIZES);

    // The error line: one more than the total can take.
    await app.evaluate(`(document.querySelector("[data-sell-stuck] input").focus(), true)`);
    await app.type("Zz too");
    await waitFor(() => app.evaluate(`!!document.querySelector('[data-item-tile="Zz too much"]')`), "the item found");
    await tapTile(app, "Zz too much");
    await lineCount(app, 16);
    await sleep(150);
    assert.ok((await read(app)).seen[15], "the item found and added last is in view");
    await tapTile(app, "Zz too much");
    await waitFor(() => app.evaluate(`!!document.querySelector('[data-sale-button] > [role="alert"]')`), "the error");
    await atEverySize(app, async (size) => {
      assertPanel(await read(app), `the error, ${size}`);
      const seen = await app.evaluate(`(() => { const box = (el) => el.getBoundingClientRect(); const r = box(document.querySelector('[data-sale-button] > [role="alert"]')); return { top: r.top, bottom: r.bottom, from: box(document.querySelector("[data-sale-panel]")).top, to: box(document.querySelector("[data-sale-button] button")).top }; })()`);
      assert.ok(seen.top >= seen.from && seen.bottom <= seen.to + 0.5, `${size}: the whole error is in view ${JSON.stringify(seen)}`);
      await picture(app, `sale-levels-error-${size}`);
    }, WIDE_SIZES);
  });
});

test("money received for the sale: its words stand over the lines, Total and the button in view", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    await openSell(app, "levels");
    await addLines(app, 6);
    await app.evaluate(`(document.querySelector("[data-split-55]").click(), true)`);
    await app.steps(["^Next$", "^Edit Cash amount$", "type:9", "^Save$", "^Back$"]);
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-panel] [data-money-received]")`), "money received");
    await atEverySize(app, async (size) => {
      await scrollLines(app, 0);
      const now = await read(app);
      assertPanel(now, `money received, ${size}`);
      const words = await app.evaluate(`(() => { const r = document.querySelector("[data-money-received]").getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; })()`);
      assert.ok(words.bottom <= now.view.bottom, `${size}: the words are in view ${JSON.stringify([words, now.view])}`);
      await picture(app, `sale-levels-money-${size}`);
    }, WIDE_SIZES);
  });
});

test("the keyboard goes through the panel in the order it is read, and Enter is Done", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    await openSell(app, "levels");
    await addLines(app, 6);
    const names = await app.evaluate(`[...document.querySelectorAll("[data-sale-panel] button:not([disabled])")].map((el) => el.getAttribute("aria-label") ?? el.textContent.trim())`);
    await app.evaluate(`(document.querySelector("[data-customer-tile]").focus(), true)`);
    const walked = [];
    for (let step = 0; step < names.length; step += 1) {
      await frames(app);
      const on = await app.evaluate(`(() => { const el = document.activeElement, r = el.getBoundingClientRect(); return { name: el.getAttribute("aria-label") ?? el.textContent.trim(), free: el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 3)) && el.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 3)) }; })()`);
      assert.ok(on.free, `${on.name}: in view with the focus, nothing over it`);
      walked.push(on.name);
      // Not past the last one: the focus would leave the page.
      if (step < names.length - 1) for (const type of ["keyDown", "keyUp"]) await app.send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    }
    assert.deepEqual(walked, names, "the order of the panel");
    assert.ok(names[0].startsWith("Customer"));
    assert.equal(names.at(-1), "Done");
    await app.evaluate(`(document.activeElement.blur(), true)`);
    await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await waitFor(() => app.evaluate(`document.querySelector("main").innerText.includes("Sale recorded")`), "Enter saves the sale");
  });
});
