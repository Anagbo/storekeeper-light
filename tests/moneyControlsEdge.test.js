import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.money_controls on My money (33) in real Edge at 340, 800 and 1280: period row, shop dropdown,
// Other dates; the dropdown's list, keyboard and outside tap; one shop has no row. Pictures with
// MONEY_SHOTS=<folder>.
const SHOTS = process.env.MONEY_SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const LONG = "Adum Central Market Provisions and Cosmetics Wholesale and Retail shop";

const otherShop = (name, key, pesewas) => `
  {
    const other = await shops.createShop(${JSON.stringify(name)});
    ids.push(other.id);
    const { createShopDatabase } = await import("./src/db/db.js");
    const database = createShopDatabase(other.id);
    await database.open();
    await database.transactions.put({ id: "0190aaaa-0000-7000-8000-0000000000${key}", type: "sale", amountPesewas: ${pesewas}, total_amount: ${pesewas}, paymentType: "cash", payment_method: "cash", cashReceivedPesewas: ${pesewas}, momoReceivedPesewas: 0, items_json: "[]", createdAt: Date.now(), updatedAt: Date.now() });
    database.close();
  }`;

const seed = (openName, others) => `
  const shopId = await openFreshShop();
  const shops = await import("./src/db/shops.js");
  await shops.saveShopName(${JSON.stringify(openName)});
  const ids = [shopId];
  ${others.join("\n")}
  await rememberShopAccounts(ids, { userId: "u-1", role: "owner" }, { replace: true });
  await recordCashSale({ amountPesewas: 1234500 });
`;

const seeds = {
  oneShop: seed("Kejetia shop", []),
  threeShops: seed(LONG, [otherShop("Tema shop", "a1", 9876500), otherShop("Bantama shop", "a2", 200000)])
};

const MEASURE = `(() => {
  const box = (selector) => { const el = document.querySelector(selector); if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const current = document.querySelector("[data-shop-current]");
  const options = [...document.querySelectorAll("[data-shop-option]")].map((el) => {
    const label = el.firstElementChild;
    const r = el.getBoundingClientRect();
    return { text: el.textContent.trim(), selected: el.getAttribute("aria-selected") === "true", check: !!el.querySelector("svg"), height: r.height, width: r.width, left: r.left, right: r.right, lines: Math.round(label.getBoundingClientRect().height / parseFloat(getComputedStyle(label).lineHeight)), size: parseFloat(getComputedStyle(el).fontSize), bg: getComputedStyle(el).backgroundColor };
  });
  const active = document.activeElement;
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    title: box("main h1"), eye: box("[data-header-right] button"), periods: box("[data-periods]"), shop: box("[data-shop-dropdown]"),
    other: box("[data-other-dates]"), first: box("[data-section-heading], [data-block=money-left]"), list: box("[role=listbox]"), main: box("main"),
    truncated: current ? current.scrollWidth > current.clientWidth : false,
    shopText: current?.textContent ?? "",
    expanded: document.querySelector("[data-shop-dropdown]")?.getAttribute("aria-expanded"),
    popup: document.querySelector("[data-shop-dropdown]")?.getAttribute("aria-haspopup"),
    label: document.querySelector("[data-shop-dropdown]")?.getAttribute("aria-label"),
    options,
    focused: active?.getAttribute("data-shop-option") !== null ? active?.textContent.trim() : active?.matches("[data-shop-dropdown]") ? "button" : "",
    total: document.querySelector("[data-block=money-left]")?.textContent ?? "",
    rows: document.querySelectorAll("[data-shop-row]").length
  };
})()`;

const KEYS = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, Home: 36, End: 35 };
async function press(app, key) {
  const event = { key, code: key, windowsVirtualKeyCode: KEYS[key] };
  await app.send("Input.dispatchKeyEvent", { type: "keyDown", ...event, ...(key === "Enter" ? { text: "\r" } : {}) });
  await app.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  await sleep(80);
}

async function tapAt(app, x, y) {
  for (const type of ["mousePressed", "mouseReleased"]) await app.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  await sleep(80);
}

async function picture(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

async function openMoney(app, name, width, height) {
  await app.open(name, width, height);
  await app.tab("Money");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-card=money-in]")`), `${name} at ${width}: My money`);
  // The list of shops is read after the first draw.
  await sleep(500);
}

const SIZES = [[340, 740], [800, 900], [1280, 800]];

test("one shop: no shop row at 340, 800 and 1280", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of SIZES) {
      await openMoney(app, "oneShop", width, height);
      const m = await app.evaluate(MEASURE);
      assert.equal(m.shop, null, `${width}: no shop row`);
      assert.ok(m.periods && m.other, `${width}: the period row and Other dates`);
      if (width !== 800) await picture(app, `one-shop-${width}`);
    }
  });
});

test("three shops: order, list, totals, keyboard, outside tap, long name", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = `${width}px`;
      await openMoney(app, "threeShops", width, height);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-shop-dropdown]")`), `${at}: the shop row`);
      let m = await app.evaluate(MEASURE);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
      // The width first: a wider button also wraps the row, and the width is what is wrong then.
      // sweep_30b point U13 (24 Dec 2026): 320px on wide, it was 240 and cut "Ama’s Provision Store".
      if (width >= 768) assert.ok(m.shop.width <= 320.5 && m.shop.width >= 280,`${at}: the button is ${m.shop.width}px`);
      assert.ok(m.periods.top >= m.title.bottom - 0.5, `${at}: the period row under the title`);
      if (width >= 1024) {
        assert.ok(m.periods.right <= m.shop.left && m.shop.right <= m.other.left, `${at}: period, shop, Other dates from left to right`);
        assert.ok(m.shop.top < m.periods.bottom && m.other.top < m.periods.bottom, `${at}: on one row`);
        assert.ok(m.first.top >= Math.max(m.periods.bottom, m.shop.bottom), `${at}: the money cards under them`);
        const middle = (box) => (box.left + box.right) / 2;
        assert.ok(Math.abs(middle(m.title) - middle(m.first)) <= 2, `${at}: the title centred over the page (${middle(m.title)} / ${middle(m.first)})`);
        assert.ok(Math.abs(m.eye.right - m.first.right) <= 2, `${at}: the eye at the far right`);
      } else {
        assert.ok(m.shop.top >= m.periods.bottom, `${at}: the shop row under the period row`);
        assert.ok(m.other.top >= m.shop.bottom, `${at}: Other dates under the shop row`);
        assert.ok(m.first.top >= m.other.bottom, `${at}: the first section after Other dates`);
      }
      assert.equal(m.shop.height, 52, `${at}: a 52px button`);
      assert.equal(m.popup, "listbox");
      assert.equal(m.label, null, `${at}: the name is the visible text`);
      assert.equal(m.shopText, LONG);
      if (width === 340) assert.ok(m.truncated, `${at}: the long name is cut with an ellipsis`);
      assert.match(m.total, /12,345\.00/, `${at}: the open shop's money`);
      await picture(app, `closed-${width}`);

      await app.evaluate(`(document.querySelector("[data-shop-dropdown]").click(), true)`);
      await sleep(100);
      m = await app.evaluate(MEASURE);
      assert.equal(m.expanded, "true");
      assert.deepEqual(m.options.map((option) => option.text), ["All shops", LONG, "Bantama shop", "Tema shop"], `${at}: All shops, then each shop by name`);
      assert.deepEqual(m.options.map((option) => option.selected), [false, true, false, false]);
      assert.deepEqual(m.options.map((option) => option.check), [false, true, false, false], `${at}: a check on the current one`);
      assert.notEqual(m.options[1].bg, m.options[0].bg, `${at}: a light fill on the current one`);
      assert.ok(m.options.every((option) => option.height >= 52 && option.size >= 17), `${at}: 52px options, 17px`);
      assert.ok(m.options.every((option) => option.right <= m.innerWidth), `${at}: the options fit`);
      if (width === 340) assert.equal(m.options[1].lines, 2, `${at}: the long name on two lines`);
      assert.ok(Math.abs(m.list.width - m.shop.width) <= 0.5, `${at}: the list is as wide as the button`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll with the list open`);
      assert.equal(m.focused, LONG, `${at}: the current option is focused`);
      await picture(app, `open-${width}`);

      // Escape closes; the focus goes back to the button.
      await press(app, "Escape");
      m = await app.evaluate(MEASURE);
      assert.equal(m.list, null, `${at}: Escape closes`);
      assert.equal(m.focused, "button");

      // Enter opens, the arrows move (round the ends), Enter chooses All shops.
      await press(app, "Enter");
      for (const [key, expected] of [["ArrowDown", "Bantama shop"], ["End", "Tema shop"], ["ArrowDown", "All shops"], ["ArrowUp", "Tema shop"], ["Home", "All shops"]]) {
        await press(app, key);
        assert.equal((await app.evaluate(MEASURE)).focused, expected, `${at}: ${key}`);
      }
      await press(app, "Enter");
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-shop-row]").length === 3`), `${at}: All shops`);
      m = await app.evaluate(MEASURE);
      assert.equal(m.list, null, `${at}: choosing closes`);
      assert.equal(m.shopText, "All shops");
      // 12,345.00 + 98,765.00 + 2,000.00: the seeded sales, as the two buttons added them.
      assert.match(m.total, /113,110\.00/, `${at}: the total of the three shops`);

      // A tap outside closes and changes nothing.
      await app.evaluate(`(document.querySelector("[data-shop-dropdown]").click(), true)`);
      await sleep(100);
      m = await app.evaluate(MEASURE);
      await tapAt(app, 4, m.title.top + 4);
      m = await app.evaluate(MEASURE);
      assert.equal(m.list, null, `${at}: a tap outside closes`);
      assert.equal(m.shopText, "All shops");

      // By its place in the list: the sidebar's shop block carries the same name.
      await app.evaluate(`(document.querySelector("[data-shop-dropdown]").click(), true)`);
      await sleep(100);
      await app.evaluate(`(document.querySelectorAll("[data-shop-option]")[1].click(), true)`);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-tiles]")`), `${at}: the open shop again`);
      m = await app.evaluate(MEASURE);
      assert.match(m.total, /12,345\.00/, `${at}: the open shop's money again`);
    }
  });
});
