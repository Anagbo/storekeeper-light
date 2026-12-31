import assert from "node:assert/strict";
import { waitFor } from "./edgeApp.js";
import { GOOD_LAYOUT, layoutOf, openWalk, place, sizeName } from "./roleWalk.js";
import { still } from "./viewerPages.js";
import { homeStands, picture, withViewerApp } from "./viewerShopsApp.js";

// Undone and changed of the owner who may only look (rules_global.view_only_owner point 7) at the sizes given: a row of
// every kind with long names and seven figures, with and without the profit switch, and 0, 8, 9 and 60 rows. Two files
// share it (viewerChangesEdge, viewerChangesWideEdge.test.js), so that they run side by side.

const switched = [["profit_on", 2], ["profit_off", 4], ["added", 4]];
const CASES = {
  each: { shops: 2, each: true, switched },
  // The costs are still in the records and in the changes: the screen alone keeps them from him.
  "each-no-profit": { shops: 2, each: true, switched, profit: false, costsSent: true },
  none: { shops: 1, empty: true },
  eight: { shops: 1, empty: true, changeRows: 8 },
  nine: { shops: 1, empty: true, changeRows: 9 },
  sixty: { shops: 1, empty: true, changeRows: 60 }
};
const COSTS = ["deliveryCorrected-cost", "cost"];
const EACH = ["returnUndone", "profitOn", "paymentUndone", "profitOff", "saleUndone", "saleUndone", "debtCorrected", "deliveryCorrected", "deliveryRemoved", "deliveryCorrected-cost", "stockCounted", "itemsReturned", "itemsReturned", "restored", "customerDeleted", "itemDeleted", "cost", "price", "price", "price"];
export const expectedKinds = (profit) => EACH.filter((kind) => profit || !COSTS.includes(kind)).map((kind) => kind.replace("-cost", ""));

export const PAGE = `(() => {
  const box = (el) => { const { left, right, top, bottom, width, height } = el.getBoundingClientRect(); return { left, right, top, bottom, width, height }; };
  const list = document.querySelector("[data-changes]");
  const rows = [...document.querySelectorAll("[data-change-row]")];
  const part = (row, name) => row.querySelector("[data-change-" + name + "]");
  const outside = rows.flatMap((row) => [...row.querySelectorAll("*")].filter((el) => el.getClientRects().length && (box(el).right > box(list).right + 0.5 || box(el).left < box(list).left - 0.5)).map((el) => el.textContent));
  // Two parts of one row that lie over each other.
  const over = rows.filter((row) => { const cells = [...row.querySelectorAll(":scope > td, :scope > th")].map((cell) => cell.firstElementChild ?? cell).filter((el) => el.textContent).map(box); return cells.some((cell, index) => index > 0 && cell.left < cells[index - 1].right - 0.5 && cells[index - 1].width > 0); }).map((row) => row.textContent);
  const texts = [...document.querySelectorAll("main *")].filter((el) => el.getClientRects().length && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()));
  const buttons = Object.fromEntries(["show-more", "show-less"].map((name) => [name, document.querySelector("[data-" + name + "]")]).filter(([, el]) => el).map(([name, el]) => [name, box(el)]));
  return {
    form: list?.dataset.changes ?? null,
    kinds: rows.map((row) => row.dataset.changeRow),
    words: rows.map((row) => ({ tag: part(row, "tag").textContent, what: part(row, "what").textContent, values: part(row, "values")?.textContent ?? "", time: part(row, "time").textContent })),
    days: document.querySelectorAll("[data-change-day]").length,
    title: document.querySelector("main h1")?.textContent, text: document.querySelector("main").textContent,
    small: [...new Set(texts.filter((el) => parseFloat(getComputedStyle(el).fontSize) < 17 && !el.closest(".text-helper")).map((el) => el.textContent))],
    top: list ? box(list).top : null, height: innerHeight, outside, over, buttons
  };
})()`;

export async function openChanges(app) {
  await homeStands(app);
  await waitFor(() => app.evaluate(`/\\d+ (today|this week|this month)/.test(document.querySelector("[data-viewer-changes]")?.textContent ?? "")`), "the row Undone and changed with its number");
  const count = Number(/(\d+) (today|this)/.exec(await app.evaluate(`document.querySelector("[data-viewer-changes]").textContent`))[1]);
  await app.evaluate(`document.querySelector("[data-viewer-changes]").click()`);
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-changes]")`), "the page");
  await still(app);
  return count;
}

async function more(app, { first, total, wide, where }) {
  let shown = first;
  while (shown < total) {
    const { buttons } = await app.evaluate(PAGE);
    assert.ok(buttons["show-more"].height >= 48 && (!wide || buttons["show-more"].width <= 240), `${where}: the button`);
    await app.click("^Show more$");
    shown = Math.min(shown + 20, total);
    await waitFor(async () => (await app.evaluate(PAGE)).kinds.length === shown, `${shown} rows on ${where}`);
  }
  const all = await app.evaluate(PAGE);
  assert.deepEqual(Object.keys(all.buttons), ["show-less"], `${where}: every row shows`);
}

export async function changesAtSizes(sizes) {
  await withViewerApp(CASES, async (app) => {
    for (const [name, { profit = true, each, changeRows = 0 }] of Object.entries(CASES)) {
      for (const size of sizes) {
        const where = `${name}, ${sizeName(size)}`;
        const wide = size[0] >= 768;
        const file = `changes-${name}-${sizeName(size).replace(" ", "-")}`;
        await openWalk(app, name, size);
        const count = await openChanges(app);
        const kinds = each ? expectedKinds(profit) : Array(changeRows).fill("price");
        assert.equal(count, kinds.length, `${where}: the number on Home is the page's`);
        const page = await app.evaluate(PAGE);
        assert.equal(page.title, "Undone and changed", where);
        assert.equal(await place(app), "Home", where);
        assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, where);
        await picture(app, file);
        if (!kinds.length) {
          assert.equal(page.form, "none", where);
          assert.match(page.text, /Nothing undone or changed\./, where);
          assert.deepEqual(page.buttons, {}, where);
          continue;
        }
        assert.equal(page.form, size[0] >= 1280 ? "table" : "list", where);
        assert.deepEqual(page.kinds, kinds.slice(0, 8), `${where}: eight at first, newest first`);
        assert.deepEqual([page.outside, page.over, page.small], [[], [], []], where);
        assert.ok(page.days >= 1, `${where}: a month has day headings`);
        assert.deepEqual(Object.keys(page.buttons), kinds.length > 8 ? ["show-more"] : [], where);
        if (kinds.length > 8) {
          await more(app, { first: 8, total: kinds.length, wide, where });
          const all = await app.evaluate(PAGE);
          assert.deepEqual(all.kinds, kinds, where);
          assert.deepEqual([all.outside, all.over, all.small, await layoutOf(app)], [[], [], [], GOOD_LAYOUT], `${where}, all`);
          if (each) {
            const returns = await app.evaluate(`[...document.querySelectorAll('[data-change-row="itemsReturned"], [data-change-row="returnUndone"]')].map((row) => row.innerText.replace(/\\s+/g, " "))`);
            assert.equal(returns.length, 3, where);
            for (const text of returns) for (const part of [/Items returned|Return undone/, /1 × Bridgestone/,/Receipt no\. 2612-00042 · Nana Akosua/, /Returned ₵1,234,567\.00/, /Refunds ₵1,234,567\.00/, /Kofi Asante/]) assert.match(text, part, where);
            assert.equal(await app.evaluate(`!!document.querySelector("[data-return-items], [data-return-undo]")`), false, `${where}: no button of returns`);
          }
          if (each && !profit) assert.doesNotMatch(all.text, /₵98[78]\.00|Cost changed/, `${where}: no cost`);
          if (each && profit) assert.match(all.text, /₵987\.00 →₵988\.00/, `${where}: the cost before and after`);
          await picture(app, `${file}-end`, { end: true });
          await app.click("^Show less$");
          await waitFor(async () => (await app.evaluate(PAGE)).kinds.length === 8, `eight again on ${where}`);
          const less = await app.evaluate(PAGE);
          assert.deepEqual(Object.keys(less.buttons), ["show-more"], where);
          assert.ok(less.top >= -1 && less.top < less.height - 100, `${where}: at the top of the list (${less.top})`);
        }
      }
    }
  });
}
