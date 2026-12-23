// A sale in progress in a real-Edge test (withEdgeApp) of a shop that sells Rice at 5.00: startSale puts one in it, and
// saleStillThere goes to Sell and finds it as it was left.
import { waitFor } from "./edgeApp.js";

export const RICE_SHOP = `await openFreshShop(); await createProduct({ name: "Rice", pricePesewas: 500 });`;

export const mainHas = (app, words, what = words) => waitFor(() => app.evaluate(`!!document.querySelector("main")?.textContent.includes(${JSON.stringify(words)})`), what);
export const has = (app, selector, what = selector) => waitFor(() => app.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), what);

// The production build opened (withEdgeApp's site), up to its bottom bar.
export async function openBuild(app) {
  await app.visit();
  await has(app, "[data-tab-bar]", "the bottom bar");
}

export async function startSale(app) {
  await has(app, "[data-item-tile]", "the item tiles");
  await app.click("^Rice, ");
  await app.click("^Add \\d");
  await app.shows("Next · ₵5\\.00$");
}

export async function saleStillThere(app) {
  await app.tab("Sell");
  await app.shows("Next · ₵5\\.00$");
  await has(app, "[data-sale-summary]", "the sale of before");
}
