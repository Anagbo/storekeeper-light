import assert from "node:assert/strict";
import { waitFor } from "./edgeApp.js";
import { SIZES } from "./uploadSizes.js";

// The sale panel of rail and wide Sell in a real browser (rules_global.sell_tiles_four point 14): the shops, what the panel
// shows and what is true of it in every state. For salePanelFootEdge and salePanelStatesEdge.
export const WIDE_SIZES = [...SIZES.filter(([, width]) => width >= 768), ["1280x600", 1280, 600]];
export const itemName = (n) => `Item ${String(n).padStart(3, "0")}`;

const LEVELS = [["base", null], ["w", "Wholesale"], ["d", "Distributor"], ["t", "Trade"], ["s", "Staff"]];
const seed = (levels) => `
  const shopId = await openFreshShop();
  await setPreference("sellMode", "items");
  await setPreference("shopName", "Ama Provisions");
  ${levels ? `await db.priceLevels.bulkAdd(${JSON.stringify(LEVELS.slice(0, levels))}.map(([id, name], sort) => ({ id, name, isBase: sort === 0, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId })));` : ""}
  for (let n = 1; n <= 20; n += 1) await createProduct({ name: "Item " + String(n).padStart(3, "0"), pricePesewas: 500, costPricePesewas: 300, ...(n === 1 && ${levels === 5} && { stock: { trackStock: true, unit: "piece", lowStockAtMilli: null, countedQuantityMilli: 1000 } }) });
  await createProduct({ name: "Zz too much", pricePesewas: 6000000000000000 });
  await becomeRole(shopId, "owner");`;
export const SEEDS = { plain: seed(0), levels: seed(3), five: seed(5) };

// What the panel shows: `view` is the part of the window its lines are seen through.
const READ = `(() => {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; };
  const panel = document.querySelector("[data-sale-panel]"), linesBox = panel.querySelector("[data-sale-lines]"), button = panel.querySelector("[data-sale-button]");
  const p = box(panel), whole = getComputedStyle(button).position === "sticky";
  const view = whole ? { top: p.top, bottom: box(button).top } : box(linesBox);
  const inPanel = (el) => { const r = box(el); return r.top >= Math.max(0, p.top) - 0.5 && r.bottom <= Math.min(innerHeight, p.bottom) + 0.5; };
  const lines = [...linesBox.querySelectorAll("[data-sale-line]")].map(box);
  const seen = (r) => r.top >= view.top - 0.5 && r.bottom <= view.bottom + 0.5;
  const main = button.querySelector("button");
  const at = box(main), middle = panel.getBoundingClientRect().left + panel.clientWidth / 2;
  const area = document.querySelector("[data-page-area]");
  return {
    panel: p, whole, innerHeight, view, lines, seen: lines.map(seen), linesOver: linesBox.scrollHeight - linesBox.clientHeight, panelOver: panel.scrollHeight - panel.clientHeight,
    customer: panel.querySelector("[data-customer-tile]") ? inPanel(panel.querySelector("[data-customer-tile]")) : null,
    title: inPanel(panel.querySelector("#this-sale")), total: inPanel(panel.querySelector("[data-sale-total]")),
    paid: [...panel.querySelectorAll('[aria-labelledby="items-how-paid"] button')].map(inPanel), button: inPanel(main), helper: inPanel(panel.querySelector("#items-done-why")),
    buttonFree: main.contains(document.elementFromPoint(middle, (at.top + at.bottom) / 2)), buttonEnd: p.bottom - box(button).bottom,
    areaOver: area.scrollWidth - area.clientWidth, sideways: panel.scrollWidth - panel.clientWidth
  };
})()`;

// Three frames: the observer, the drawing after it, and the scroll that is asked a frame later.
export const frames = (app) => app.evaluate(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))`);
export async function read(app) {
  await frames(app);
  return app.evaluate(READ);
}
export const scrollPage = (app, part) => app.evaluate(`(() => { const area = document.querySelector("[data-page-area]"); area.scrollTop = (area.scrollHeight - area.clientHeight) * ${part}; return true; })()`);
// The box that scrolls the lines: their own, or the panel in a low window.
export const scrollLines = (app, part) => app.evaluate(`(() => { for (const box of [document.querySelector("[data-sale-lines]"), document.querySelector("[data-sale-panel]")]) box.scrollTop = (box.scrollHeight - box.clientHeight) * ${part}; return true; })()`);
export const lineCount = (app, count) => waitFor(() => app.evaluate(`document.querySelectorAll("[data-sale-line]").length === ${count}`), `${count} lines`);
export const tapTile = (app, name) => app.evaluate(`(document.querySelector('[data-item-tile="${name}"]').click(), true)`);

export async function openSell(app, name) {
  await app.open(name, 1280, 800);
  await app.tab("Sell");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-sell-foot]")`), "Sell");
  for (const count of [12, 20]) {
    await app.evaluate(`(document.querySelector("[data-sell-tiles-toggle]").click(), true)`);
    await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-tile]").length === ${count}`), `${count} tiles`);
  }
}
export async function addLines(app, count) {
  for (let n = 1; n <= count; n += 1) {
    await tapTile(app, itemName(n));
    await lineCount(app, n);
  }
  await frames(app);
}

// True in every state: the panel is in the window, the button in view and free, nothing runs over sideways.
export function assertPanel(now, where) {
  const told = `${where}: ${JSON.stringify({ ...now, lines: now.lines.length })}`;
  assert.ok(now.panel.top >= 0 && now.panel.bottom <= now.innerHeight + 0.5, `the panel is in the window. ${told}`);
  assert.ok(now.button && now.buttonFree && now.helper, `the button and its line are in view. ${told}`);
  assert.ok(now.areaOver <= 0 && now.sideways <= 0, `nothing runs over sideways. ${told}`);
  if (now.whole) {
    assert.ok(Math.abs(now.buttonEnd - 1) <= 1, `the button ends the panel. ${told}`);
    return;
  }
  assert.ok(now.panelOver <= 0, `the panel does not scroll. ${told}`);
  assert.ok(now.title && now.customer !== false, `Customer and This sale stay above. ${told}`);
  assert.ok(now.total && now.paid.length === 4 && now.paid.every(Boolean), `Total and the four tiles are in view. ${told}`);
}
