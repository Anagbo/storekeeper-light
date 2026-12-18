import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wiring 24 SELLER TAG ON EVERY PHONE (phone test 1, 12 Dec 2026) in real Edge at 340px, the owner's
// phone: a salesperson's sale shows "Sold by Kofi Mensah" on one line, the owner's own sale no tag, every
// row 48px or taller, nothing overflows.
const SEEDS = {
  owner: `const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  await recordCashSale({ amountPesewas: 500 });
  const theirs = await recordCashSale({ amountPesewas: 700 });
  await db.transactions.update(theirs.id, { actorId: "u-2" });
  await db.syncState.put({ key: "staffNames", staff: [{ userId: "u-1", name: "Ama" }, { userId: "u-2", name: "Kofi Mensah" }] });`
};

const MEASURE = `(() => {
  const rows = [...document.querySelectorAll('[role="listitem"]')];
  if (rows.length < 2) return null;
  const box = (el) => el.getBoundingClientRect();
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    rows: rows.map((row) => {
      const tag = row.querySelector("[data-sold-by]");
      const lineHeight = tag ? parseFloat(getComputedStyle(tag).lineHeight) : 0;
      return {
        amount: row.querySelector("[data-row-amount]")?.textContent ?? "",
        height: box(row).height,
        tag: tag?.textContent ?? null,
        tagLines: tag ? Math.round((box(tag).height - 4) / lineHeight) : 0,
        tagInside: tag ? box(tag).left >= box(row).left && box(tag).right <= box(row).right + 0.5 : true,
        overflow: [...row.querySelectorAll("*")].some((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible")
      };
    })
  };
})()`;

test("24 at 340px in Edge: the salesperson's row shows Sold by Kofi Mensah on one line, the owner's none", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    await app.open("owner", 340, 740);
    // Today’s transactions is a button on Home, not a row of the account sheet (layout_v2 points 4 and 10).
    await app.menuRow("Today’s transactions");
    const m = await waitFor(async () => {
      const measured = await app.evaluate(MEASURE);
      return measured?.rows.some((row) => row.tag) && measured;
    }, "the rows with the seller tag");
    const theirs = m.rows.find((row) => /7\.00/.test(row.amount));
    const mine = m.rows.find((row) => /5\.00/.test(row.amount));
    assert.equal(theirs.tag, "Sold by Kofi Mensah");
    assert.equal(mine.tag, null, "the owner's own sale has no tag");
    assert.equal(theirs.tagLines, 1, "the tag is one line");
    assert.equal(theirs.tagInside, true);
    for (const row of m.rows) {
      assert.ok(row.height >= 48, `row ${row.amount} is 48px or taller (${row.height})`);
      assert.equal(row.overflow, false, `row ${row.amount}: nothing overflows`);
    }
    assert.ok(m.scrollWidth <= m.innerWidth, "no sideways scroll");
  });
});
