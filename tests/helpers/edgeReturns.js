// Returns (2.5.0) in real Edge (withEdgeApp): shops with one sale to return, and the way to its screens with real clicks.
import { waitFor } from "./edgeApp.js";

const LONG = "Motorcycle rear tyre 14 inch heavy duty tubeless number";
export const LONG_CUSTOMER = "Nana Akosua Agyemang-Prempeh Boateng Oppong";

// A shop with `count` items of long names (or Tyre, of 45.00) and lines of them, `quantity` of each, as page code.
// The first item is counted: 10 before the sale.
export const shopWith = (count, quantity = 6) => `
  const shopId = await openFreshShop();
  window.__db = db;
  const { recordStockArrived } = await import("./src/db/stock.js");
  const lines = [];
  for (let n = 1; n <= ${count}; n += 1) {
    const name = ${count} === 1 && ${quantity} === 6 ? "Tyre" : "${LONG} " + n;
    const item = await createProduct({ name, pricePesewas: 4500, ...(n === 1 && { stock: { trackStock: true, unit: "piece", countedQuantityMilli: 0 } }) });
    if (n === 1) await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: 10000 }] });
    lines.push({ productId: item.id, name, quantityMilli: ${quantity * 1000}, unit: "piece", unitPricePesewas: 4500 });
  }
  const total = lines.length * ${quantity} * 4500;
  const role = (name) => rememberShopAccounts([shopId], { userId: "u-1", role: name }, { replace: true });
  await role("owner");`;
export const CASH = "await recordCashSale({ amountPesewas: total, saleItems: lines });";
// Part paid: 40.00 is still owed.
export const credit = (name) => `
  const { recordDebtCollection } = await import("./src/db/debts.js");
  const { debtId } = await recordCreditSale({ amountPesewas: total, name: ${JSON.stringify(name)}, saleItems: lines });
  await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: total - 4000 }] });`;

export const has = (app, selector) => app.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
export const sees = (app, selector) => waitFor(() => has(app, selector), selector);
export const textOf = (app, selector) => app.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, " ").trim() ?? null`);
export const press = (app, selector, index = 0) => waitFor(() => app.evaluate(`(() => {
  const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
  if (!el || el.disabled || !el.getClientRects().length) return false;
  el.click();
  return true;
})()`), `${selector} ${index}`);

// Undo this return, and the answer to its question.
export async function undoReturn(app) {
  await press(app, "[data-return-undo]");
  await waitFor(async () => (await textOf(app, "#leave-draft-question")) === "Undo this return?", "the question");
  await press(app, "[role=alertdialog] [data-look=leave]");
}

// 30 of the newest sale, from Today's transactions: a row of the phone's list or of the wide table.
export async function openCashSale(app) {
  await app.menuRow("Today");
  await press(app, "[data-row-open]");
  await app.shows("Done$");
}
// 30 in the credit view, from the customer's page.
export async function openCreditSale(app) {
  await app.tab("Owed");
  await press(app, "[data-person-open]");
  await press(app, "[data-credit-open]");
  await sees(app, "[data-credit-lines]");
}
// Return items, with `pieces` of the first line chosen, then Where do they go?
export async function choose(app, pieces) {
  await press(app, "[data-return-items]");
  for (let n = 1; n <= pieces; n += 1) {
    await press(app, "[data-return-more]");
    await waitFor(async () => (await textOf(app, "[data-return-quantity]")) === String(n), `${n} chosen`);
  }
  await press(app, "[data-return-next]");
  await sees(app, "[data-return-record]");
}
export async function record(app) {
  await press(app, "[data-return-record]");
  await sees(app, "[data-return-recorded]");
}
