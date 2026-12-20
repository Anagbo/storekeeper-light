import { sleep, waitFor } from "./edgeApp.js";

// The shop, the clock, the seven screens and the still picture of the palette tests in real Edge.

export const WIDTH = 340;
// Taller than a phone, so the pictures show most of each screen without scrolling.
export const HEIGHT = 1400;

// The same clock in every run: it starts at 10:00 on 20/12/2026 and runs on from there.
export const CLOCK = `(() => {
  const RealDate = Date;
  const start = new RealDate(2026, 11, 20, 10, 0, 5).getTime();
  const now = () => Math.floor(start + performance.now());
  window.Date = class extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(now()); }
    static now() { return now(); }
  };
})();`;

export const SEEDS = {
  shop: `
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const { saveShopName } = await import("./src/db/shops.js");
  await saveShopName("Accra Shop");
  const day = 86400000;
  const now = Date.now();
  await createProduct({ name: "Rice", price: "25.00" });
  await createProduct({ name: "Sugar", price: "12.00" });
  await recordCreditSale({ name: "Amoto", amountPesewas: 2700, dueDate: "2026-12-10", creditReason: "Rice", now: now - 30 * day });
  await recordCreditSale({ name: "Esi", phone: "0241234567", amountPesewas: 9000, dueDate: "2026-12-21", creditReason: "Sugar", now: now - 2 * day });
  await recordCreditSale({ name: "Kofi", amountPesewas: 4500, creditReason: "Rice", now: now - 3600000 });
  await recordCashSale({ amountPesewas: 5000, paymentMethod: "cash", now: now - 7200000 });
  await recordCashSale({ amountPesewas: 3000, paymentMethod: "cash", now: now - day });
  await recordExpense({ amountPesewas: 1500, paidAmountPesewas: 1500, category: "transport", paidWith: "cash", now: now - 1800000 });`
};

const press = (app, selector) => waitFor(() => app.evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.offsetParent);
  if (!el) return false;
  el.click();
  return true;
})()`), selector);
const details = (row) => async (app) => {
  await app.tab("Money");
  await press(app, "[data-more-details-row]");
  await press(app, row);
};

export const SCREENS = [
  ["Sell", (app) => app.tab("Sell")],
  ["Items", (app) => app.tab("Items")],
  ["Owed", (app) => app.tab("Owed")],
  ["Money", (app) => app.tab("Money")],
  ["Menu", async (app) => { await app.tab("Home"); await app.openMenu(); }],
  ["Stock", details('[data-details-group="HowMyStockFared"]')],
  ["What-sells", details('[data-details-group="WhatSells"]')]
];

// A picture once the screen is still: animations finished, no caret, and two pictures in a row the same.
export async function picture(app, what) {
  await app.evaluate(`(() => {
    const style = document.createElement("style");
    style.textContent = "* { caret-color: transparent !important; }";
    document.head.append(style);
    return true;
  })()`);
  let last = "";
  return waitFor(async () => {
    await app.evaluate("document.getAnimations().forEach((a) => { try { a.finish(); } catch {} }), true");
    const { data } = await app.send("Page.captureScreenshot", { format: "png" });
    const still = data === last;
    last = data;
    if (!still) await sleep(400);
    return still && data;
  }, `${what}: a still picture`);
}
