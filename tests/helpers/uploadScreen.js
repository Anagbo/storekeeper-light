import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { newBrowserFolder, sleep, waitFor } from "./edgeApp.js";

// Upload items (95) in a real browser: the shop, the files on disk and the steps of a person.

export const HEADING = ["Item name", "Selling price", "Cost", "Quantity", "Unit", "Low stock warning"];
export const LONG_NAME = "Peak evaporated full cream milk in the big family tin, box of forty-eight";

// The items a shop has: `count` of them, the first ones used by the files below. The upload never sees them as anything
// but items of the shop.
export const shopItems = (count, { role = "owner", name = "Ama Provisions" } = {}) => `
  const shopId = await openFreshShop();
  await setPreference("sellMode", "items");
  await setPreference("shopName", ${JSON.stringify(name)});
  const names = ["Milo", "Rice", "Sugar", "Gari", "Soap", "Beans", ${JSON.stringify(LONG_NAME)}];
  const items = Array.from({ length: ${count} }, (_, index) => ({ name: names[index] ?? "Shop item " + String(index + 1).padStart(3, "0"), price: 1000, cost: 800 }));
  for (const { name, price, cost } of items) await createProduct({ name, pricePesewas: price, costPricePesewas: cost, unit: "piece" });
  await becomeRole(shopId, ${JSON.stringify(role)});
`;

const line = (cells, separator) => cells.map((cell) => (String(cell).includes(separator) ? `"${cell}"` : cell)).join(separator);
export const csv = (rows, { heading = HEADING, separator = "," } = {}) => `${[heading, ...rows].map((cells) => line(cells, separator)).join("\r\n")}\r\n`;
export const newRows = (count, from = 1) => Array.from({ length: count }, (_, index) => [`New item ${String(index + from).padStart(3, "0")}`, "25.00", "18.00", "40", "piece", ""]);

// 124 rows of every kind for a shop of shopItems(7 or more): 5 left out, 5 look again (3 new, and the prices of Rice and
// Beans), 2 changed, 110 ready, 2 there.
export const EVERY_KIND = [
  ["Rice 5 kg", "abc", "18.00", "10", "", ""],
  ["01-Feb", "12.00", "", "", "", ""],
  ["", "5.00", "", "", "", ""],
  ["Oil", "1o", "x", "2.5", "piece", ""],
  ["A price that somebody wrote in words, all of it", "twelve cedis and fifty pesewas", "", "", "", ""],
  ["Bread", "5.00", "9.00", "", "", ""],
  ["Eggs", "3.00", "4.00", "30", "", ""],
  ["Tea", "2.00", "6.00", "", "", ""],
  ["Milo", "12.00", "8.00", "", "", ""],
  ["Rice", "100000.00", "80000.00", "", "", ""],
  ["Beans", "1.00", "8.00", "", "", ""],
  [LONG_NAME, "11.00", "9.00", "", "", ""],
  ["Gari", "10.00", "8.00", "", "", ""],
  ["Sugar", "10.00", "8.00", "", "", ""],
  ...newRows(110)
];

// A folder of its own under the system's temp folder, for the files a person chooses.
export function uploadFolder() {
  const dir = newBrowserFolder();
  return {
    dir,
    file(name, content) {
      const path = join(dir, name);
      writeFileSync(path, content);
      return path;
    }
  };
}

export const UPLOAD = "main:has([data-upload-shop])";
export const step = (app, name) => waitFor(() => app.evaluate(`!!document.querySelector("${{ choose: "[data-upload-choose]", check: "[data-upload-list] table, [data-upload-list] p", saved: "[data-upload-saved]" }[name]}")`), `the ${name} step`);

export async function openUpload(app) {
  await app.tab("Items");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-upload-items]")`), "Upload items on the Items screen");
  await app.evaluate(`document.querySelector("[data-upload-items]").click()`);
  await step(app, "choose");
}

// Chooses a real file on disk, as the browser's own window would.
export async function chooseFile(app, path) {
  await app.send("DOM.enable");
  const { root } = await app.send("DOM.getDocument", { depth: 0 });
  const { nodeId } = await app.send("DOM.querySelector", { nodeId: root.nodeId, selector: `input[type="file"][data-field-exempt="file"]` });
  await app.send("DOM.setFileInputFiles", { nodeId, files: [path] });
}

export const text = (app, selector) => app.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent.replace(/\\s+/g, " ").trim() ?? null`);
export const refusal = (app) => waitFor(() => text(app, "[data-upload-problem]"), "the reason under Choose file");
export const tileCounts = (app) => app.evaluate(`Object.fromEntries([...document.querySelectorAll("[data-upload-tile]")].map((tile) => [tile.dataset.uploadTile, tile.querySelector("[data-upload-tile-count]").textContent]))`);

// The items on the phone, by name.
export const savedItems = (app) => app.evaluate(`(async () => {
  const open = await new Promise((resolve, reject) => { indexedDB.databases().then((list) => Promise.all(list.map(({ name }) => new Promise((done) => { const request = indexedDB.open(name); request.onsuccess = () => done(request.result); request.onerror = () => done(null); })))).then(resolve, reject); });
  const found = [];
  for (const database of open) {
    if (database?.objectStoreNames.contains("products")) {
      found.push(...await new Promise((resolve) => { const request = database.transaction("products").objectStore("products").getAll(); request.onsuccess = () => resolve(request.result); request.onerror = () => resolve([]); }));
    }
    database?.close();
  }
  return Object.fromEntries(found.filter((item) => !item.deletedAt).map((item) => [item.name, { price: item.defaultPricePesewas, cost: item.cost_price_pesewas ?? null }]));
})()`);

const PICTURES = fileURLToPath(new URL("../../agent-handoff/pictures/upload3b/", import.meta.url));

// Only when they are asked for: $env:UPLOAD_PICTURES = "1", or a pattern of the names to keep ("^sale-levels-15-").
export async function picture(app, name) {
  const wanted = process.env.UPLOAD_PICTURES;
  if (!wanted || (wanted !== "1" && !new RegExp(wanted).test(name))) return;
  await sleep(250);
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  const path = join(PICTURES, `${name}.png`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.from(data, "base64"));
}
