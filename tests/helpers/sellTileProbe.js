import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";

// The Sell item tiles read in real Edge: shared by sellTileSizesEdge and sellRowsRealisticEdge.

// A real small shop: short and long prices, a two-line name, every kind of stock chip, and two items without stock.
const stock = (count, unit = "piece") => `{ trackStock: true, unit: "${unit}", lowStockAtMilli: 5000, countedQuantityMilli: ${count} }`;
export const REALISTIC_SHOP = `
  await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Bread", pricePesewas: 500, stock: ${stock(20000)} });
  await createProduct({ name: "Coffee", pricePesewas: 300, stock: ${stock(3000)} });
  await createProduct({ name: "Milo", pricePesewas: 3000, stock: ${stock(120000)} });
  await createProduct({ name: "Sugar", pricePesewas: 104500, stock: ${stock(0)} });
  await createProduct({ name: "Motorbike tyre 130/70-12", pricePesewas: 125000, stock: ${stock(3000)} });
  await createProduct({ name: "Rice", pricePesewas: 1200, stock: ${stock(2500, "kg")} });
  await createProduct({ name: "Soap", pricePesewas: 400 });
  await createProduct({ name: "Salt", pricePesewas: 200 });`;

// ownHeight: what the tile needs by itself (a grid row stretches a tile to its tallest neighbour).
export const TILES = `[...document.querySelectorAll("[data-item-tile]")].filter((t) => t.offsetParent).map((t) => {
  const box = (el) => el.getBoundingClientRect(); const cs = getComputedStyle(t);
  const name = t.querySelector("[data-tile-name]"); const price = t.querySelector("[data-tile-price]");
  const chip = t.querySelector("[data-stock-chip]"); const avatar = t.querySelector("[data-tile-avatar]");
  const lines = (el) => { const range = document.createRange(); range.selectNodeContents(el); return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size; };
  const edges = ["paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth"].reduce((sum, key) => sum + parseFloat(cs[key]), 0);
  const inside = (el) => box(el).left >= box(t).left - 0.5 && box(el).right <= box(t).right + 0.5 && box(el).top >= box(t).top - 0.5 && box(el).bottom <= box(t).bottom + 0.5;
  const parts = [name, price, chip].filter(Boolean);
  return { name: t.dataset.itemTile, width: box(t).width, height: box(t).height,
    ownHeight: Math.max(parseFloat(cs.minHeight) || 0, box(name.parentElement).height + edges),
    avatar: avatar ? box(avatar).width : 0, nameLines: lines(name), priceLines: lines(price), chipLines: chip ? lines(chip) : 0,
    chipBeside: chip ? box(chip).left >= box(price).right && box(chip).top < box(price).bottom && box(price).top < box(chip).bottom : null,
    row: { room: box(name.parentElement).width, price: box(price).width, chip: chip ? box(chip).width : 0 },
    smallest: Math.min(...parts.map((el) => parseFloat(getComputedStyle(el).fontSize))),
    cut: parts.some((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY !== "visible"),
    inside: parts.every(inside), inSale: Boolean(t.querySelector("[data-count-badge]")) };
})`;

// The phone tile's hard checks: 48px or taller, 17px text, no avatar, nothing cut, price and chip on one line each.
export function checkTiles(tiles, at) {
  for (const tile of tiles) {
    const what = `${at}: ${tile.name}`;
    assert.ok(tile.height >= 48, `${what}: 48px or taller (${tile.height})`);
    assert.ok(tile.smallest >= 17, `${what}: 17px text (${tile.smallest})`);
    assert.equal(tile.cut, false, `${what}: nothing is cut`);
    assert.equal(tile.inside, true, `${what}: name, price and chip stay inside the tile`);
    assert.equal(tile.avatar, 0, `${what}: no avatar on the phone`);
    assert.equal(tile.priceLines, 1, `${what}: the price is on one line`);
    if (tile.chipLines) assert.equal(tile.chipLines, 1, `${what}: the stock chip is not wrapped`);
  }
}

const round = (n) => Math.round(n * 100) / 100;
export function printTiles(tiles, at) {
  for (const t of tiles) console.log(`${at} | ${t.name}${t.inSale ? " (in the sale)" : ""}: ${round(t.width)} wide, own height ${round(t.ownHeight)} (drawn ${round(t.height)}), avatar ${t.avatar}, name ${t.nameLines} line(s), chip ${t.chipBeside === null ? "none" : t.chipBeside ? "beside the price" : "UNDER the price"}, room ${round(t.row.room)}: price ${round(t.row.price)} + chip ${round(t.row.chip)}`);
}

// A picture of the screen, only when TILE_SHOTS_DIR=<folder> is set (TILE_SHOTS_NAME names the set).
export async function shootTiles(app, name) {
  const folder = process.env.TILE_SHOTS_DIR;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${folder}/${process.env.TILE_SHOTS_NAME ?? "now"}-${name}.png`, Buffer.from(data, "base64"));
}
