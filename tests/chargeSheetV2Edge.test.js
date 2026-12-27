import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { addItem, sellSeed } from "./helpers/sellBar.js";

// layout_v2 point 8 step b (V2-3) in real Edge at 340x667 and 360x740: Review and pay is a sheet over Sell. At most
// 85% of the screen, under the header, white with a rounded top; the body scrolls and the main button row
// stays pinned and visible (main button 56px and full width, no Back beside it: sheet_no_back; every control 48px or
// more); nothing overflows sideways; focus moves into the sheet and back to Next when it closes; Sell below is inert
// (a tap on the dim area closes the sheet, it never reaches Sell); the X, the phone's back and the dim area close
// it. With 1 and with 5 lines. At 1280x800 D9 is unchanged: no sheet.
const SEEDS = { shop: sellSeed(6) };
const skip = !browser && "no browser";
const SIZES = [[340, 667], [360, 740]];

const SHEET = `(() => {
  const sheet = document.querySelector("[data-charge-sheet]");
  if (!sheet || !sheet.offsetParent && getComputedStyle(sheet).position !== "fixed") return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width }; };
  const body = sheet.querySelector("[data-charge-body]");
  const row = sheet.querySelector("[data-charge-row]");
  const main = sheet.querySelector('[data-look="main"]');
  const backs = sheet.querySelectorAll('button[aria-label="Back"]').length;
  const header = document.querySelector("[data-pos-header]");
  const behind = document.querySelector("[data-charge-behind]");
  const dimAt = document.elementFromPoint(innerWidth / 2, box(header).bottom + 8);
  const controls = [...sheet.querySelectorAll("button")].filter((b) => b.offsetParent);
  const split = sheet.querySelector("[data-split-55]");
  const cs = getComputedStyle(sheet);
  return {
    innerWidth, innerHeight, scrollWidth: document.documentElement.scrollWidth,
    sheet: box(sheet), radius: parseFloat(cs.borderTopLeftRadius), bg: cs.backgroundColor,
    role: sheet.getAttribute("role"), name: document.getElementById(sheet.getAttribute("aria-labelledby"))?.textContent,
    body: { ...box(body), scrollHeight: body.scrollHeight, clientHeight: body.clientHeight, overflowY: getComputedStyle(body).overflowY },
    row: box(row), main: { ...box(main), text: main.textContent.trim() }, backs,
    header: box(header),
    focusInside: sheet.contains(document.activeElement),
    behindInert: behind?.inert === true, behindHidden: behind?.getAttribute("aria-hidden") === "true",
    dimOnTop: !!dimAt?.closest("[data-charge-dim]"),
    tabBarShown: !!document.querySelector("[data-tab-bar]")?.offsetParent,
    small: controls.filter((b) => b.getBoundingClientRect().height < 47.5).map((b) => b.getAttribute("aria-label") || b.textContent.trim()),
    outside: controls.filter((b) => b.getBoundingClientRect().right > innerWidth + 0.5 || b.getBoundingClientRect().left < -0.5).map((b) => b.textContent.trim()),
    splitCut: split ? split.scrollWidth > split.clientWidth + 1 : null,
    lines: sheet.querySelectorAll("strong.font-amount").length - 1
  };
})()`;

const readSheet = async (app) => { await sleep(150); return app.evaluate(SHEET); };
const open = (app) => waitFor(() => app.evaluate(SHEET), "the Review and pay sheet");
const closed = (app) => waitFor(() => app.evaluate(`!document.querySelector("[data-charge-sheet]")`), "the sheet closed");

function checkSheet(s, at) {
  assert.equal(s.role, "dialog", `${at}: a dialog`);
  assert.equal(s.name, "Review and charge", `${at}: named by today's word`);
  assert.equal(s.bg, "rgb(255, 255, 255)", `${at}: white`);
  assert.ok(s.radius >= 20, `${at}: rounded top (${s.radius})`);
  assert.ok(s.sheet.height <= s.innerHeight * 0.85 + 1, `${at}: at most 85% of the screen (${s.sheet.height} of ${s.innerHeight})`);
  assert.ok(Math.abs(s.sheet.bottom - s.innerHeight) <= 1, `${at}: on the bottom edge`);
  assert.ok(s.sheet.top >= s.header.bottom - 0.5, `${at}: under the header`);
  assert.ok(s.row.top >= s.sheet.top && s.row.bottom <= s.innerHeight + 0.5, `${at}: the main button row is visible`);
  assert.ok(s.main.height >= 55.5, `${at}: main button 56px (${s.main.height})`);
  assert.equal(s.backs, 0, `${at}: no Back on a sheet with an X`);
  assert.ok(Math.abs(s.main.width - (s.row.width - 32)) <= 1, `${at}: the main button is full width (${s.main.width} of ${s.row.width})`);
  assert.deepEqual(s.small, [], `${at}: every control 48px or more`);
  assert.deepEqual(s.outside, [], `${at}: nothing outside the screen`);
  assert.ok(s.scrollWidth <= s.innerWidth, `${at}: no sideways scroll`);
  assert.equal(s.splitCut, false, `${at}: Split payment is not cut`);
  assert.equal(s.body.overflowY, "auto", `${at}: the body scrolls`);
  assert.ok(s.behindInert && s.behindHidden, `${at}: Sell below is inert and hidden from screen readers`);
  assert.equal(s.dimOnTop, true, `${at}: the dim area is on top of Sell`);
  assert.equal(s.tabBarShown, false, `${at}: the tab bar is covered`);
}

test("the Review and pay sheet at 340x667 and 360x740: 1 line, then 5 lines; focus, the pinned row, nothing cut", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = `${width}x${height}`;
      await app.open("shop", width, height);
      await app.toSell();
      await addItem(app, "Item 01");
      await app.click("^Next · ");
      await open(app);
      const one = await readSheet(app);
      checkSheet(one, `${at} 1 line`);
      assert.equal(one.lines, 1, `${at}: one sale line`);
      assert.equal(one.focusInside, true, `${at}: focus moved into the sheet`);
      assert.equal(one.main.text, "Done", `${at}: Done for Cash`);
      await app.click("^Close$");
      await closed(app);
      // Next takes focus as soon as it can be pressed (the items may still be loading when Sell shows).
      const focused = await waitFor(() => app.evaluate(`document.activeElement?.closest("[data-sell-bar]") ? document.activeElement.textContent.replace(/\\s+/g, " ").trim() : ""`), `${at}: focus back on Next`, 3000).catch(() => "");
      assert.match(focused, /^Next · /, `${at}: focus back on Next`);

      for (const name of ["Item 02", "Item 03", "Item 04", "Item 05"]) await addItem(app, name);
      await app.click("^Next · ");
      await open(app);
      const five = await readSheet(app);
      checkSheet(five, `${at} 5 lines`);
      assert.equal(five.lines, 5, `${at}: five sale lines`);
      // Scrolled to the end, the last control is above the pinned row, which never moved.
      await app.evaluate(`(() => { const b = document.querySelector("[data-charge-body]"); b.scrollTop = b.scrollHeight; return true; })()`);
      const end = await readSheet(app);
      const splitBottom = await app.evaluate(`document.querySelector("[data-split-55]").getBoundingClientRect().bottom`);
      assert.ok(splitBottom <= end.row.top + 0.5, `${at}: Split payment ends above the row (${splitBottom} / ${end.row.top})`);
      assert.ok(Math.abs(end.row.top - five.row.top) <= 0.5, `${at}: the row stays pinned`);
      for (const choice of ["MoMo", "Owe", "Split payment", "Cash"]) {
        await app.click(`^${choice}$`);
        const pressed = await app.evaluate(`[...document.querySelectorAll("[data-charge-sheet] [aria-pressed=true]")].map((b) => b.getAttribute("aria-label") || b.textContent.trim())`);
        assert.equal(pressed.length, 1, `${at}: one choice selected`);
        assert.match(pressed[0], new RegExp(choice), `${at}: ${choice} selected`);
        checkSheet(await readSheet(app), `${at} ${choice}`);
      }
    }
  });
});

test("the sheet closes with the X, the phone's back and the dim area; Sell keeps the cart (340x667)", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("shop", 340, 667);
    await app.toSell();
    await addItem(app, "Item 01");
    for (const [name, close] of [
      ["the X", () => app.click("^Close$")],
      ["the phone's back", () => app.evaluate("history.back(), true")],
      ["the dim area", () => app.evaluate(`(() => { const h = document.querySelector("[data-pos-header]").getBoundingClientRect(); document.elementFromPoint(innerWidth / 2, h.bottom + 8).click(); return true; })()`)]
    ]) {
      await app.click("^Next · ");
      await open(app);
      await close();
      await closed(app);
      const sell = await app.evaluate(`({ bar: !!document.querySelector("[data-sell-bar]")?.offsetParent, tabs: !!document.querySelector("[data-tab-bar]")?.offsetParent, badge: !!document.querySelector('[data-item-tile="Item 01"] [data-count-badge]') })`);
      assert.deepEqual(sell, { bar: true, tabs: true, badge: true }, `${name}: Sell with its bar, the tabs and the cart`);
    }
  });
});

test("wide 1280x800: D9 unchanged, no sheet", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("shop", 1280, 800);
    await app.toSell();
    await app.click("^Item 01, ");
    // D9 asks How many? (38) as a dialog when the item needs it; otherwise the tile adds 1 at once.
    await sleep(300);
    if (await app.evaluate(`[...document.querySelectorAll("button")].some((b) => /^Add 1$/.test(b.textContent.trim()) && b.offsetParent)`)) {
      await app.click("^1$");
      await app.click("^Add 1$");
    }
    await waitFor(() => app.evaluate(`[...document.querySelectorAll('[data-look="main"]')].some((b) => /Done/.test(b.textContent) && !b.disabled && b.offsetParent)`), "D9 with its Done");
    assert.equal(await app.evaluate(`!!document.querySelector("[data-charge-sheet]")`), false, "no sheet on wide");
    await app.click("^MoMo$");
    await app.click("^Next$");
    await app.shows("Customer sends to my number");
    await app.evaluate("history.back(), true");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-other-amount]")?.offsetParent`), "back on D9");
    assert.equal(await app.evaluate(`!!document.querySelector("[data-charge-sheet]")`), false, "still no sheet");
  });
});
