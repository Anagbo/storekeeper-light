import { waitFor } from "./edgeApp.js";
import { csv, LONG_NAME, step } from "./uploadScreen.js";

// Stock arrived (80) and Upload stock (96) in a real browser: the shop with counted items, the files and the way there.

export const STOCK_HEADING = ["Item name", "Quantity", "Cost", "New selling price"];
export const stockCsv = (rows) => csv(rows, { heading: STOCK_HEADING });

// name, price, cost, on hand (null: not counted), unit.
const NAMED = [
  ["Milo tin", 2500, 1800, 12, "piece"], ["Bread", 400, 300, 1, "piece"], ["Tyre 265/65R17", 125000, 98000, 3, "piece"],
  ["Sugar", 300, 210, 6, "kg"], ["Soap", 600, 400, 0, "piece"], ["Cooking oil 1 litre", 3200, 2650, 3, "bottle"],
  ["Matches", 100, 80, 20, "piece"], ["Milk (tin)", 900, 700, 4, "piece"], [LONG_NAME, 1000, 800, 2, "piece"],
  ["Air freshener", 500, 350, 0, "piece"], ["Kerosine", 1000, 750, 6.5, "litre"], ["Rice", 400, 300, 5, "piece"],
  ["Gari", 500, 300, 7, "piece"], ["AT airtime", 1000, null, null, "piece"]
];

// The named items, counted as the form does it, and `more` counted ones that are only written down (saving any of those
// would count again from nothing). counted: false for a shop that counts no item.
export const stockShop = ({ more = 0, counted = true, role = "owner", name = "Kennedy’s" } = {}) => `
  const shopId = await openFreshShop();
  await setPreference("sellMode", "items");
  await setPreference("shopName", ${JSON.stringify(name)});
  for (const [name, pricePesewas, costPricePesewas, onHand, unit] of ${JSON.stringify(NAMED)}) {
    const isCounted = ${counted} && onHand !== null;
    await createProduct({ name, pricePesewas, ...(costPricePesewas !== null && { costPricePesewas }), unit, stock: isCounted ? { trackStock: true, unit, countedQuantityMilli: onHand * 1000 } : { trackStock: false } });
  }
  const [template] = await db.products.toArray();
  const { onHandMilli: _, ...plain } = template;
  await db.products.bulkAdd(Array.from({ length: ${more} }, (_, index) => ({ ...plain, id: "more-" + index, name: "Shop item " + String(index + 1).padStart(3, "0"), trackStock: true, unit: "piece", onHandMilli: 5000, lowStockAtMilli: null, defaultPricePesewas: 1000, cost_price_pesewas: 800 })));
  await becomeRole(shopId, ${JSON.stringify(role)});
`;

// 64 rows of every kind for a shop of stockShop({ more: 60 }): 4 left out, 5 look again (the tyre and the matches 10 times
// off, the soap in two rows, the milk below its cost), 2 changed, 53 ready.
export const EVERY_STOCK_KIND = [
  ["Milo tin", "24", "18.50", ""],
  ["Tyre 265/65R17", "8", "980.00", "125.00"],
  ["Bread", "40", "3.20", "5.00"],
  ["Mlik (tin)", "24", "7.20", ""],
  ["AT airtime", "50", "", ""],
  ["Gari", "a carton with some more", "twelve cedis and fifty", ""],
  ["", "5", "", ""],
  ["Soap", "48", "4.50", ""],
  ["Sugar", "50.5", "2.20", ""],
  ["Soap", "12", "", ""],
  ["Matches", "200", "9.00", ""],
  ["Milk (tin)", "10", "7.00", "6.00"],
  [LONG_NAME, "3", "9.00", "11.00"],
  ...Array.from({ length: 51 }, (_, index) => [`Shop item ${String(index + 1).padStart(3, "0")}`, "10", "8.00", ""])
];

export async function openStockArrived(app) {
  await app.menuRow("Items");
  await app.click("^Stock arrived$");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile], [data-nothing-counted]")`), "Stock arrived");
}

export async function openUploadStock(app) {
  await openStockArrived(app);
  await app.evaluate(`document.querySelector("[data-upload-stock]").click()`);
  await step(app, "choose");
}

// The date field of 80 and of 96, and a day in it as the browser's own calendar gives it.
export const DAY = `[data-field-exempt="arrivedOn"]`;
const two = (n) => String(n).padStart(2, "0");
export const typedDay = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
export const shownDay = (date) => `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()}`;
export const daysAgo = (days) => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days); };
export const setDay = (app, date) => app.evaluate(`(() => {
  const input = document.querySelector(${JSON.stringify(DAY)});
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(typedDay(date))});
  input.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
})()`);

export const typeInto = async (app, selector, text) => {
  await app.evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); input.focus(); input.select?.(); return true; })()`);
  await app.type(text);
};
