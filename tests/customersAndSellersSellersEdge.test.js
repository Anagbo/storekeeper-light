import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { seedLargeShop } from "./helpers/largeShop.js";
import { ENV } from "./helpers/lookChecks.js";

// The card Sales by seller (rules_global.group_c point 3) in real Edge: at 340px and wide with long names and
// amounts, then one timing in the large shop (printed, never asserted). SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

// Today: the owner, and two sellers with long names and amounts; one sale and one payment of the second undone.
async function seedSellers() {
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const { currentShopDatabase } = await import("./src/db/db.js");
  const database = currentShopDatabase();
  await database.syncState.put({ key: "staffNames", staff: [
    { userId: "s-1", name: "Akosua Frimpomaa Owusu-Ansah" }, { userId: "s-2", name: "Kwabenaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
  ] });
  await recordCashSale({ amountPesewas: 999_999_900 });
  const now = Date.now();
  const record = (id, fields) => ({
    shopId, deviceId: "seed", actorId: "seed-phone", v: 1, id, createdAt: now, updatedAt: now,
    total_amount: fields.amountPesewas, payment_method: "cash", items_json: "[]", note: "", ...fields
  });
  const sold = (id, soldBy, amountPesewas) => record(id, { type: "sale", paymentType: "cash", soldBy, amountPesewas });
  await database.transactions.bulkAdd([
    sold("a", "s-1", 500_000_000), sold("b", "s-2", 400_000_000), sold("c", "s-2", 100),
    record("undo-c", { type: "income_reversal", reversalOfTransactionId: "c", amountPesewas: 100 }),
    record("paid", { type: "income", collectionType: "debt_collection", collectionId: "c-1", soldBy: "s-2", amountPesewas: 200 }),
    record("undo-paid", { type: "income_reversal", reversalOfTransactionId: "paid", amountPesewas: 200 })
  ]);
}

const PAGE = `(() => {
  const card = document.querySelector('main [data-money-card="sellers"]');
  if (!card || card.querySelectorAll("[data-seller-row]").length !== 3 || document.fonts.status !== "loaded") return null;
  const text = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const box = (el) => el.getBoundingClientRect();
  const own = box(card);
  const inside = [...card.querySelectorAll("*")];
  const leaves = inside.filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()));
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth, width: own.width,
    rows: [...card.querySelectorAll("[data-seller-row]")].map((row) => {
      const [count, amount] = row.querySelectorAll("[data-row-fact]");
      const words = document.createRange();
      words.selectNodeContents(amount);
      return { name: text(row.querySelector("[data-row-name]")), count: text(count), amount: text(amount), height: box(row).height,
        amountLines: new Set([...words.getClientRects()].map((r) => Math.round(r.bottom))).size,
        facts: [...row.querySelectorAll("[data-seller-fact]")].map(text) };
    }),
    outside: inside.filter((el) => { const r = box(el); return r.left < own.left - 0.5 || r.right > own.right + 0.5 || el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline"; }).map(text),
    // Helper lines are 13px (wide_v2, 23 Dec 2026): only the shared text-helper class may be under 17px.
    small: leaves.filter((el) => !el.closest(".text-helper, [data-strips]") && parseFloat(getComputedStyle(el).fontSize) < 17).map(text)
  };
})()`;

test("the sellers card in Edge at 340 and 1280: it fits with long names and amounts", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { sellers: `await (${seedSellers})();` }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 640], [1280, 800]]) {
      await app.open("sellers", width, height);
      await app.tab("Money");
      await app.click("^More details$");
      await app.click("^Customers and sellers$");
      const at = `${width}px`;
      const page = await waitFor(() => app.evaluate(PAGE), at);
      if (SHOTS) {
        const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
        writeFileSync(join(SHOTS, `sellers-${width}.png`), Buffer.from(data, "base64"));
      }
      // Under the headings Seller, Sales and Amount (rules_global.column_headings): the rows have the values only.
      assert.deepEqual(page.rows.map(({ name, count, amount, facts }) => [name, count, amount, facts]), [
        ["You", "1", "₵9,999,999.00", []],
        ["Akosua Frimpomaa Owusu-Ansah", "1", "₵5,000,000.00", []],
        ["Kwabenaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "1", "₵4,000,000.00", ["Undone sales: 1", "Undone payments: 1"]]
      ], at);
      assert.ok(page.scrollWidth <= page.innerWidth, `${at}: no sideways scroll (${page.scrollWidth})`);
      assert.deepEqual(page.outside, [], `${at}: nothing outside the card or cut`);
      assert.deepEqual(page.small, [], `${at}: no text under 17px`);
      for (const row of page.rows) {
        assert.ok(row.height >= 43.5, `${at}: ${row.name} is a strip of 44px or taller (${row.height})`);
        assert.equal(row.amountLines, 1, `${at}: ${row.amount} on one line`);
      }
      // Wide: the card is one column of two, not stretched across the page.
      if (width === 1280) assert.ok(page.width < 640, `${at}: half the page (${page.width})`);
    }
  });
});

test("the sellers card of a large shop: This month (timed at 6x slowdown)", { skip, timeout: 600_000 }, async (t) => {
  await withEdgeApp({ seeds: { large: `await (${seedLargeShop})({ people: true });` }, env: ENV }, async (app) => {
    await app.open("large", 390, 844);
    await app.openMenu();
    await app.click("^More details");
    await app.click("^Customers and sellers$");
    const rows = `document.querySelectorAll('[data-money-card="sellers"] [data-seller-row]').length`;
    await waitFor(() => app.evaluate(`${rows} === 3`), "the card of Today", 60_000);
    // From the tap to the card painted with the new period: its old content goes first (the loading line).
    const timed = (tap) => app.evaluate(`new Promise((resolve) => {
      let gone = false;
      const start = performance.now();
      ${tap}
      const look = () => {
        const now = performance.now() - start;
        const count = ${rows};
        if (count === 0) gone = true;
        if ((gone && count > 0) || now > 60000) requestAnimationFrame(() => resolve(gone && count > 0 ? now : null));
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    })`);
    const period = (index) => `[...document.querySelectorAll("[data-periods] button")].at(${index}).click();`;
    const times = [];
    for (let run = 0; run < 3; run += 1) {
      await app.send("Emulation.setCPUThrottlingRate", { rate: 6 });
      times.push(await timed(period(-1)));
      await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      await timed(period(0));
    }
    assert.ok(times.every((time) => time !== null), "the card was drawn");
    t.diagnostic(`Customers and sellers, This month, 22,800 sales and payments, CPU 6x slower: the sellers card after ${times.map(Math.round).join(", ")} ms`);
  });
});
