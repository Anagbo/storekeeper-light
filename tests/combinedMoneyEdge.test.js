import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.combined_money on My money (33) in real Edge at 340, 393 and 1280: an owner with two shops
// on this phone sees All shops | the open shop; All shops shows one hero (the total) and a row per shop.
// Nothing overflows, the selector and the rows are 48px or taller, the selected segment has the mint look.

const seeds = {
  twoShops: `
    const shopId = await openFreshShop();
    const shops = await import("./src/db/shops.js");
    await shops.saveShopName("Kejetia shop");
    const other = await shops.createShop("Adum Central Market Provisions and Cosmetics shop");
    await rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "owner" }, { replace: true });
    await recordCashSale({ amountPesewas: 1234500 });
    const { createShopDatabase } = await import("./src/db/db.js");
    const adum = createShopDatabase(other.id);
    await adum.open();
    await adum.transactions.put({ id: "0190aaaa-0000-7000-8000-0000000000a1", type: "sale", amountPesewas: 9876500, total_amount: 9876500, paymentType: "cash", payment_method: "cash", cashReceivedPesewas: 9876500, momoReceivedPesewas: 0, items_json: "[]", createdAt: Date.now(), updatedAt: Date.now() });
    adum.close();
  `
};

const MEASURE = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, height: r.height, overflow: el.scrollWidth > el.clientWidth + 1 }; };
  const segments = [...document.querySelectorAll("[data-segment]")].map((el) => ({ ...box(el), selected: el.getAttribute("aria-checked") === "true", bg: getComputedStyle(el).backgroundColor, border: getComputedStyle(el).borderTopColor, text: el.textContent.trim() }));
  const rows = [...document.querySelectorAll("[data-shop-row] > *")].map((el) => ({ ...box(el), text: el.innerText }));
  const big = [...document.querySelectorAll("main *")].filter((el) => el.children.length === 0 && el.textContent.trim() && parseFloat(getComputedStyle(el).fontSize) > 40).length;
  const note = document.querySelector("[data-all-shops-note]");
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth, segments, rows, big,
    heroes: document.querySelectorAll("[data-block=money-left]").length,
    noteSize: note ? parseFloat(getComputedStyle(note).fontSize) : 0,
    rowNameSizes: [...document.querySelectorAll("[data-shop-row] .truncate")].map((el) => parseFloat(getComputedStyle(el).fontSize)),
    text: document.querySelector("main").innerText
  };
})()`;

test("combined money at 340, 393 and 1280: selector, one hero, rows that fit", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of [[340, 740], [393, 852], [1280, 800]]) {
      const at = `${width}px`;
      await app.open("twoShops", width, height);
      await (width < 768 ? app.menuRow("My money") : app.steps(["^My money$"]));
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-segment]").length === 2 && !!document.querySelector("[data-card=money-in]")`), `${at}: My money with the selector`);
      let m = await app.evaluate(MEASURE);
      assert.deepEqual(m.segments.map((segment) => segment.selected), [false, true], `${at}: the open shop is selected by default`);
      assert.equal(m.segments[1].text, "Kejetia shop");

      await app.click("^All shops$");
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-shop-row]").length === 2 && /Updated|Not updated yet/.test(document.querySelector("[data-shop-rows]").innerText)`), `${at}: the rows`);
      await sleep(300);
      m = await app.evaluate(MEASURE);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll (${m.scrollWidth} > ${m.innerWidth})`);
      assert.equal(m.heroes, 1, `${at}: one hero`);
      if (width >= 1024) assert.equal(m.big, 1, `${at}: only the hero amount is above 40px`);
      const [all, shop] = m.segments;
      assert.ok(all.selected && !shop.selected, `${at}: All shops selected`);
      assert.equal(all.bg, "rgb(209, 250, 229)", `${at}: mint #D1FAE5`);
      assert.equal(all.border, "rgb(3, 84, 63)", `${at}: dark-green border`);
      for (const segment of m.segments) {
        assert.ok(segment.height >= 48, `${at}: segment ${segment.text} is ${segment.height}px`);
        assert.ok(segment.right <= m.innerWidth, `${at}: segment ${segment.text} fits`);
      }
      for (const row of m.rows) {
        assert.ok(row.height >= 48, `${at}: row ${row.text} is ${row.height}px`);
        assert.ok(row.right <= m.innerWidth && !row.overflow, `${at}: row ${row.text} fits`);
      }
      assert.match(m.text, /Kejetia shop/);
      assert.match(m.text, /Not updated yet/, `${at}: never pulled`);
      assert.match(m.text, /Shows what each shop last sent\. Sales still on other phones are not in yet\./);
      assert.match(m.text, /111,110\.00/, `${at}: the total of both shops`);
      assert.doesNotMatch(m.text, /See who|Where the money went/);
      // rules_global.all_shops_charts (measured in allShopsChartsEdge.test.js).
      assert.match(m.text, /Sold each day[^]*Sales by shop/, `${at}: the two cards of All shops`);
      assert.ok(m.rowNameSizes.every((size) => size >= 17), `${at}: row names 17px or larger`);
      if (width >= 1024) assert.ok(m.noteSize >= 17, `${at}: the note is 17px on wide`);

      // Hide amounts covers the rows and the total.
      await app.click("Hide amounts|Show amounts");
      await waitFor(() => app.evaluate(`!/\\d\\.\\d\\d/.test(document.querySelector("main").innerText)`), `${at}: every amount hidden`);
      await app.click("Hide amounts|Show amounts");
      await waitFor(() => app.evaluate(`/111,110\\.00/.test(document.querySelector("main").innerText)`), `${at}: amounts back`);
    }
  });
});
