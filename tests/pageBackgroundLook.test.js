import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// The page is white again (owner, 20 Dec 2026; V2-1c had painted it #F1F5F9): the token page_bg is still painted
// in ONE place, the page shell, and every white card on the white page keeps a visible line.
// Also layout_v2 point 5 (the tab bar's inner spacing).

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// ---- The scan: one token, one place, no screen sets its own page white ----

test("page_bg: one token in theme.js, painted once on .pos-app; no shell or screen sets its own page white", () => {
  const theme = read("src/pos/theme.js");
  assert.match(theme, /pageBg: "#ffffff"/, "the token is written once, in theme.js, and it is white");
  assert.match(theme, /"--pos-page-bg": colors\.pageBg/);
  const css = read("src/pos/theme.css");
  assert.match(css, /\.pos-app \{[^}]*background: var\(--pos-page-bg[^}]*\}/, "theme.css paints the token on the page shell");
  // The hex is not written anywhere else as a page fill: the shells below carry no page colour of their own.
  for (const file of ["src/pos/PosApp.jsx", "src/pos/AccessLost.jsx", "src/pos/PendingRecordsQuestion.jsx", "src/App.jsx"]) {
    const source = read(file);
    for (const line of source.split("\n").filter((text) => /\bpos-app\b|min-h-screen|data-page-area/.test(text))) {
      assert.doesNotMatch(line, /\bbg-white\b|bg-\[#(fff|ffffff|F1F5F9)\]|\bbg-light-tile\b/i, `${file}: a page shell sets its own background: ${line.trim().slice(0, 120)}`);
    }
  }
  assert.doesNotMatch(read("src/pos/PosApp.jsx"), /DASHBOARD_BACKGROUND|backgroundColor/, "PosApp paints no page colour of its own");
  assert.match(css, /background: var\(--pos-page-bg, #ffffff\)/, "the fallback is white too");
  // Fields are white (a base-layer rule, so a field's own bg utility still wins).
  assert.match(read("src/styles.css"), /\.pos-app :is\(input, textarea, select\)[^{]*\{\s*background-color: #fff;/);
});

// ---- Real Edge ----

const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const WHITE = "rgb(255, 255, 255)";
// SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;

const SEEDS = {
  shop: `
  await setPreference("posSetupCompleted", true);
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const { saveShopName } = await import("./src/db/shops.js");
  await saveShopName("Accra Shop");
  await createProduct({ name: "Rice", price: "25.00" });
  await createProduct({ name: "Sugar", price: "12.00" });
  await recordCreditSale({ name: "Amoto", amountPesewas: 2700, creditReason: "Rice", now: Date.now() - 86_400_000 });`
};

// Every white box (radius 12px or more, 120 x 40 or larger) whose nearest painted ancestor is the white page,
// with no visible 1px border: a card that would melt into the page.
const CARDS = `(() => {
  const area = document.querySelector("[data-page-area]");
  if (!area) return null;
  const shell = document.querySelector(".pos-app");
  const paint = (el) => { for (let e = el.parentElement; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (c !== "rgba(0, 0, 0, 0)" && c !== "transparent") return e; } return null; };
  const bare = [];
  let cards = 0;
  for (const el of area.querySelectorAll("*")) {
    const cs = getComputedStyle(el);
    if (cs.backgroundColor !== "${WHITE}" || !el.offsetParent) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 120 || r.height < 40 || parseFloat(cs.borderTopLeftRadius) < 12) continue;
    if (paint(el) !== shell) continue;
    cards += 1;
    const edge = (side) => parseFloat(cs["border" + side + "Width"]) >= 1 && cs["border" + side + "Style"] !== "none" && cs["border" + side + "Color"] !== "rgba(0, 0, 0, 0)";
    if (!(edge("Top") && edge("Left") && edge("Right") && edge("Bottom"))) bare.push((el.getAttribute("data-testid") || el.className.toString()).slice(0, 80) + " " + Math.round(r.width) + "x" + Math.round(r.height));
  }
  return { cards, bare, shell: getComputedStyle(shell).backgroundColor, header: document.querySelector("header") ? getComputedStyle(document.querySelector("header")).backgroundColor : null, bar: document.querySelector("[data-tab-bar]") ? getComputedStyle(document.querySelector("[data-tab-bar]")).backgroundColor : null };
})()`;

// The two screens behind Money → More details.
const details = (row) => async (app) => {
  await app.tab("Money");
  await press(app, "[data-more-details-row]");
  await press(app, row);
};
const press = (app, selector) => waitFor(() => app.evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.offsetParent);
  if (!el) return false;
  el.click();
  return true;
})()`), selector);

const SCREENS = [
  ["Home", (app) => app.tab("Home")],
  ["Items", (app) => app.tab("Items")],
  ["Sell", (app) => app.tab("Sell")],
  ["Owed", (app) => app.tab("Owed")],
  ["Money", (app) => app.tab("Money")],
  ["Stock", details('[data-details-group="HowMyStockFared"]')],
  ["What sells", details('[data-details-group="WhatSells"]')],
  ["Menu", async (app) => { await app.tab("Home"); await app.openMenu(); }]
];

test("the page, header and tab bar are white, and every white card on the page keeps its hairline (340, 360 and 1280)", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 667], [360, 740], [1280, 800]]) {
      for (const [name, reach] of SCREENS) {
        await app.open("shop", width, height);
        // Wide screens have no Home tab or account button of their own: Sell is the start there.
        if (width >= 768 && (name === "Home" || name === "Menu")) continue;
        await reach(app);
        await sleep(600);
        const at = `${width} ${name}`;
        const m = await waitFor(() => app.evaluate(CARDS), `${at}: the screen`);
        if (SHOTS) {
          const { data } = await app.send("Page.captureScreenshot", { format: "png" });
          writeFileSync(join(SHOTS, `${name.replaceAll(" ", "-")}-${width}.png`), Buffer.from(data, "base64"));
        }
        assert.equal(m.shell, WHITE, `${at}: the page shell is the white page_bg`);
        // Stock and What sells are pages with Back: no header or tab bar of the shell to read there.
        if (width < 768 && name !== "Stock" && name !== "What sells") {
          assert.equal(m.header, WHITE, `${at}: the header is white`);
          assert.equal(m.bar, WHITE, `${at}: the tab bar is white`);
        }
        assert.deepEqual(m.bare, [], `${at}: a white card on the white page has no hairline`);
      }
    }
  });
});

// The tab bar: 56px high (plus the safe area, 0 here), inside a tab the 3px bar, 8px, the 20px icon, the 12px
// label, 8px; the label's bottom is at least 6px above the bar's bottom edge, labels under the icons.
// V2-3b: five slots; the centre one is the Sell circle (its 24px icon, size and float: tests/fiveSlotBarEdge.test.js),
// so the icon checks are for the four tabs, the label checks for all five.
const BAR = `(() => {
  const bar = document.querySelector("[data-tab-bar]");
  if (!bar) return null;
  const b = bar.getBoundingClientRect();
  return {
    height: b.height, innerWidth, scrollWidth: document.documentElement.scrollWidth,
    tabs: [...bar.querySelectorAll("[data-tab]")].map((tab) => {
      const t = tab.getBoundingClientRect();
      const icon = tab.querySelector("svg").getBoundingClientRect();
      const label = [...tab.children].at(-1);
      const l = label.getBoundingClientRect();
      return { name: tab.getAttribute("data-tab"), sell: tab.hasAttribute("data-sell-slot"), w: t.width, h: t.height, icon: { w: icon.width, h: icon.height, top: icon.top - t.top, bottom: icon.bottom }, label: { size: parseFloat(getComputedStyle(label).fontSize), top: l.top, aboveEdge: b.bottom - l.bottom, wraps: l.height > 16 }, below: l.top >= icon.bottom - 0.5 };
    })
  };
})()`;

test("tab bar spacing at 340, 360 and 393: 56px high, icon 20px, label 12px under it, the label 6px or more above the bottom edge", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: {} }, async (app) => {
    for (const width of [340, 360, 393]) {
      await app.open("shop", width, 740);
      const m = await waitFor(() => app.evaluate(BAR), `${width}: the tab bar`);
      const at = `${width}`;
      assert.equal(m.height, 56, `${at}: the bar is 56px plus the safe area (0 here)`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
      assert.equal(m.tabs.length, 5);
      for (const tab of m.tabs) {
        assert.equal(tab.label.size, 12, `${at} ${tab.name}: label 12px`);
        assert.ok(tab.below, `${at} ${tab.name}: the label is under the icon`);
        assert.ok(!tab.label.wraps, `${at} ${tab.name}: the label is one line`);
        assert.ok(tab.label.aboveEdge >= 6, `${at} ${tab.name}: the label is ${tab.label.aboveEdge}px above the bar's bottom edge (6 or more)`);
        assert.ok(tab.w >= 48 && tab.h >= 48, `${at} ${tab.name}: 48px target`);
        if (tab.sell) continue;
        assert.equal(tab.icon.w, 20, `${at} ${tab.name}: icon 20px`);
        assert.equal(tab.icon.h, 20, `${at} ${tab.name}: icon 20px`);
        assert.ok(tab.icon.top >= 10 && tab.icon.top <= 12, `${at} ${tab.name}: 3px bar plus about 8px above the icon (${tab.icon.top})`);
      }
    }
  });
});

test("the tab bar height still adds the safe area under the 56px", () => {
  const source = read("src/pos/PosComponents.jsx");
  assert.match(source, /data-tab-bar=""[^>]*h-\[calc\(56px\+env\(safe-area-inset-bottom\)\)\][^>]*pb-\[env\(safe-area-inset-bottom\)\]/);
});
