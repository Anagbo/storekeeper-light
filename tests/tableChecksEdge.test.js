import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { PALETTES } from "../src/theme/palettes.js";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { LONG, seedLists } from "./helpers/headingsShop.js";
import { ENV } from "./helpers/lookChecks.js";
import { stripeOf } from "./helpers/rowStripe.js";

// SLOW tier. rules_global.row_stripes and column_headings in real Edge at 340 and 1280, in Green and in Earth: the
// counted items of Profit details, the payments of My plan (striped on the phone, tiles on wide) and the shared phone's
// own page (no stripe: its rows open something). SHOTS=<folder> also makes the pictures of every list with headings, the
// Stock page in all eight palettes on one sheet, and index.html.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const LOOKS = [["default", "Green"], ["earth", "Earth"]];

const SEEDS = {
  // Names of 40 characters beside ordinary ones, amounts of ₵99,999.00, and five payments of the plan.
  shop: `await (${seedLists})(${JSON.stringify(LONG)}, 9999900);
  const { currentShopDatabase } = await import("./src/db/db.js");
  const day = 86400000;
  await currentShopDatabase().planPayments.bulkAdd([["cash", 5000, "confirmed"], ["momo_direct", 9999900, "confirmed"], ["momo_paystack", 5000, "failed"], ["cash", 5000, "reversed"], ["momo_direct", 5000, "waiting"]]
    .map(([method, amountPesewas, status], index) => ({ id: "plan-" + index, planId: "monthly", method, amountPesewas, reference: "", status, confirmedBy: "", createdAt: Date.now() - (150 - index * 30) * day })));`,
  // The owner's own phone and one that three people share, against a fake server in the page.
  phone: `const shopId = await openFreshShop();
  const { appDb, getDevice } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama Mensah" });
  await rememberShopAccounts([shopId], { userId: "owner-1", role: "owner" }, { replace: true });
  await auth.setApiUrl("http://fake.test");
  const { deviceId } = await getDevice();
  const people = [["u-2", "Kwabena Mensah"], ["u-3", "Nana Akosua"], ["u-4", ${JSON.stringify(LONG)}]];
  const json = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
  auth.setAuthFetch(async (url) => {
    const path = new URL(url).pathname;
    const shop = "/v1/shops/" + shopId;
    if (path === "/v1/auth/refresh") return json(200, { accessToken: "a", refreshToken: "stub-refresh", accessExpiresAt: Date.now() + 900000, refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: "owner", shopIds: [shopId] });
    if (path === shop + "/staff") return json(200, people.map(([userId, name], index) => ({ userId, name, phone: "+23320876543" + index, role: "salesperson", devices: [] })));
    if (path === "/v1/devices") return json(200, [
      { id: deviceId, name: "Tecno Spark 10", lastSeenAt: Date.now(), revokedAt: null, shared: false, sellerCount: 0, users: [{ userId: "owner-1", userName: "Ama Mensah", role: "owner" }] },
      { id: "d-2", name: "Samsung A14", lastSeenAt: Date.now() - 60000, revokedAt: null, shared: true, sellerCount: 3, signedInUserId: "u-2", users: people.map(([userId, userName]) => ({ userId, userName, role: "salesperson" })) }
    ]);
    if (path === shop + "/devices/d-2/sellers") return json(200, { deviceId: "d-2", shopId, shared: true, sellers: people.map(([userId, name], index) => ({ userId, name, pinSet: index !== 1 })) });
    return json(404, { error: "not_found" });
  });`
};
const EACH_LOAD = `const { applyPalette } = await import("./src/theme/applyPalette.js");
window.__palette = (palette) => { applyPalette(palette); return true; };`;

const press = (app, selector) => waitFor(() => app.evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.offsetParent);
  el?.click();
  return !!el;
})()`), selector);
const details = (group) => async (app) => {
  await app.tab("Money");
  await press(app, "[data-more-details-row]");
  await press(app, `[data-details-group="${group}"]`);
};
const settings = (...taps) => async (app, width) => {
  if (width < 768) await app.openMenu("^Open menu$|^Menu$");
  await app.click("^Settings$");
  for (const name of taps) await app.click(name);
};

// [name, its words, seed, how it is opened, what has to be there]
const VIEWS = [
  ["counted-items", "Profit details, Counted items", "shop", async (app) => { await app.tab("Money"); await press(app, "[data-profit-counts]"); }, "[data-profit-details-sheet] [data-counted-row]"],
  ["plan-payments", "My plan, payments", "shop", settings("^My plan"), "[data-row=payment]"],
  ["staff-phone", "The shared phone", "phone", settings("^Staff and devices", "^Shared phone, "), "[data-staff-row]"],
  ["who-owes-you", "Who owes you, by how long", "shop", details("CustomersAndSellers"), "[data-owed-age-row]"],
  ["paid-you-most", "Customers who paid you most", "shop", details("CustomersAndSellers"), "[data-customers-row]"],
  ["sellers-customers-page", "Sales by seller, Customers and sellers", "shop", details("CustomersAndSellers"), '[data-money-card="sellers"] [data-seller-row]'],
  ["sellers-my-money", "Sales by seller, My money", "shop", (app) => app.tab("Money"), '[data-card="sales-by-seller"] [data-seller-row]'],
  ["not-sold", "Not sold in 30 days", "shop", details("WhatSells"), '[data-what-sells-list="slow"] [data-what-sells-row]'],
  ["running-out", "Running out soon", "shop", details("HowMyStockFared"), "[data-run-out-row]"]
];

// The rows of a view: their own colour, height, and whether a word of them is outside the screen.
const ROWS = (selector) => `(() => {
  const rows = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.getClientRects().length);
  if (!rows.length || document.fonts.status !== "loaded") return null;
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const colour = (el) => {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = getComputedStyle(el).backgroundColor;
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
    return a === 0 ? null : [r, g, b];
  };
  const outside = (el) => { const range = document.createRange(); range.selectNodeContents(el); return [...range.getClientRects()].some((r) => r.width && (r.left < 0 || r.right > innerWidth)); };
  // The boxes of the row's texts, line by line; two texts that share more than 2px across and 4px down lie over each other.
  const covered = (row) => {
    const boxes = [];
    const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(walk.currentNode);
      for (const r of range.getClientRects()) if (r.width > 1) boxes.push({ node: walk.currentNode, r });
    }
    return boxes.some((a, i) => boxes.slice(i + 1).some((b) => a.node !== b.node
      && Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 2 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 4));
  };
  return {
    covered: rows.filter(covered).map((row) => row.textContent),
    sideways: document.documentElement.scrollWidth - innerWidth,
    heads: [...(rows[0].closest("table")?.querySelectorAll("thead th") ?? [])].map((head) => head.textContent),
    rows: rows.map((row) => ({ text: row.textContent, strip: !!row.closest("[data-strips]"), colour: colour(row), cells: [...(row.cells ?? [])].map(colour), card: row.closest("[data-strip-card]") && colour(row.closest("[data-strip-card]")), height: row.getBoundingClientRect().height, outside: outside(row) }))
  };
})()`;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
// rules_global.strips: white strips on a card in the palette's tint.
function checkRows(at, rows, palette) {
  const tint = rgb(stripeOf(palette, 7));
  rows.forEach(({ strip, colour, cells, card, height }, index) => {
    const row = `${at}, row ${index + 1}`;
    assert.ok(strip, `${row}: a strip`);
    assert.ok(card?.every((value, i) => Math.abs(value - tint[i]) <= 1), `${row}: its card ${card} is the tint ${tint}`);
    assert.equal(colour, null, `${row}: no colour behind the strip`);
    for (const cell of cells) assert.deepEqual(cell, [255, 255, 255], `${row}: white`);
    assert.ok(height >= 43.5, `${row}: ${height}px high`);
  });
}
const CHECKS = {
  "counted-items": (at, { heads, rows }, width, palette) => {
    assert.deepEqual(heads, width === 340 ? ["Item", "Profit"] : ["Item", "Quantity", "Sold", "Paid for one", "Profit"], at);
    assert.equal(rows.length, 2, at);
    assert.ok(rows.some(({ text }) => text.includes(LONG) && text.includes("₵99,999.00")), `${at}: the long name with the long amount`);
    checkRows(at, rows, palette);
  },
  "plan-payments": (at, { rows }, width, palette) => {
    assert.equal(rows.length, 5, at);
    if (width === 340) checkRows(at, rows, palette);
    else assert.ok(rows.every(({ strip }) => !strip), `${at}: tiles, no strips`);
  },
  "staff-phone": (at, { rows }) => {
    assert.equal(rows.length, 3, at);
    for (const { strip, height, text } of rows) assert.deepEqual([strip, height >= 48], [false, true], `${at}: ${text}, no strip and 48px or taller`);
  }
};

const painted = (app) => app.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
async function capture(app) {
  await painted(app);
  return (await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true })).data;
}

test("Counted items, the payments of My plan and the shared phone at 340 and 1280, in Green and Earth", { skip, timeout: 600_000 }, async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: SEEDS, env: ENV, eachLoad: EACH_LOAD }, async (app) => {
    // Without pictures only the three screens that no other Edge test of these rules opens.
    for (const [name, , seed, open, rows] of VIEWS.filter(([name]) => SHOTS || CHECKS[name])) {
      for (const [width, height] of [[340, 1000], [1280, 900]]) {
        await app.open(seed, width, height);
        await open(app, width);
        await waitFor(() => app.evaluate(ROWS(rows)), `${name}, ${width}px`);
        await app.evaluate(`document.querySelector(${JSON.stringify(rows)}).scrollIntoView({ block: "center" })`);
        for (const [palette] of LOOKS) {
          const at = `${name}, ${width}px, ${palette}`;
          await app.evaluate(`__palette(${JSON.stringify(palette)})`);
          const page = await app.evaluate(ROWS(rows));
          if (SHOTS) writeFileSync(join(SHOTS, `${name}-${width}-${palette}.png`), Buffer.from(await capture(app), "base64"));
          assert.ok(page.sideways <= 0, `${at}: no sideways scroll`);
          assert.ok(!page.rows.some(({ outside }) => outside), `${at}: no word outside the screen`);
          assert.deepEqual(page.covered, [], `${at}: no words over other words`);
          CHECKS[name]?.(at, page, width, palette);
        }
      }
    }
  });
});

test("Stock and My money in all eight palettes on one sheet, and the index (SHOTS)", { skip: skip || (SHOTS ? false : "set SHOTS=<folder> for the pictures"), timeout: 300_000 }, async () => {
  mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: SEEDS, env: ENV, eachLoad: EACH_LOAD }, async (app) => {
    const pictures = {};
    for (const [name, open, rows, sizes] of [
      ["Stock", details("HowMyStockFared"), "[data-run-out-row]", [[1280, 1000], [340, 2150]]],
      ["My money", (page) => page.tab("Money"), '[data-card="sales-by-seller"] [data-seller-row]', [[1280, 1700], [340, 2900]]]
    ]) for (const [width, height] of sizes) {
      await app.open("shop", width, height);
      await open(app);
      await waitFor(() => app.evaluate(ROWS(rows)), `${name}, ${width}px`);
      for (const palette of Object.keys(PALETTES)) {
        await app.evaluate(`__palette(${JSON.stringify(palette)})`);
        pictures[`${name}-${width}-${palette}`] = await capture(app);
      }
    }
    const figures = (width) => ["Stock", "My money"].map((name) => `<div>${Object.keys(PALETTES).map((palette) => `<figure class="w${width}"><figcaption>${name}, ${palette}</figcaption><img src="data:image/png;base64,${pictures[`${name}-${width}-${palette}`]}"></figure>`).join("")}</div>`).join("");
    const sheet = `<style>body{margin:20px;background:#fff;font:600 20px system-ui}div{display:flex;flex-wrap:wrap;gap:16px;margin-bottom:24px}figure{margin:0}img{display:block;width:100%;border:1px solid #ccc}.w1280{width:640px}.w340{width:310px}</style>${figures(1280)}${figures(340)}`;
    await app.send("Emulation.setDeviceMetricsOverride", { width: 2648, height: 3000, deviceScaleFactor: 1, mobile: false });
    await app.evaluate(`(async () => {
      document.head.innerHTML = "";
      document.body.innerHTML = ${JSON.stringify(sheet)};
      await Promise.all([...document.images].map((image) => image.decode()));
      return true;
    })()`);
    const height = await app.evaluate("Math.ceil(document.body.lastElementChild.getBoundingClientRect().bottom) + 20");
    await app.send("Emulation.setDeviceMetricsOverride", { width: 2648, height, deviceScaleFactor: 1, mobile: false });
    writeFileSync(join(SHOTS, "eight-palettes.png"), Buffer.from(await capture(app), "base64"));
  });
  const row = ([name, words]) => `<h2>${words}</h2>${[340, 1280].map((width) => `<div class="w${width}">${LOOKS.map(([palette, title]) => `<figure><figcaption>${title}, ${width}px</figcaption><img src="${name}-${width}-${palette}.png" alt="${words}, ${title}, ${width}px"></figure>`).join("")}</div>`).join("")}`;
  writeFileSync(join(SHOTS, "index.html"), `<!doctype html><meta charset="utf-8"><title>Lists with headings, in strips</title>
<style>body{font:17px system-ui;margin:24px}div{display:flex;gap:16px;overflow-x:auto;align-items:flex-start;margin-bottom:16px}figure{margin:0;flex:none}figcaption{font-weight:600;padding:8px 0}img{width:340px;border:1px solid #ccc}.w1280 img{width:900px}.sheet{width:100%}</style>
${VIEWS.map(row).join("\n")}
<h2>Stock and My money in all eight palettes</h2><img class="sheet" src="eight-palettes.png" alt="Stock and My money in all eight palettes">
`);
});
