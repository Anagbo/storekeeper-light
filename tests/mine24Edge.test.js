import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// 24 on a shared phone in real Edge at 360 and 1280: the Mine chip fits next to the others, "Sold by"
// tags show, and Mine (after nobody, then a chosen seller) leaves only that person's sale and its money.
// No sideways scroll, nothing cut off, filter chips 48px or taller and on one line.
// The phone is signed in as a salesperson who may see spending (an owner session never uses the seller list:
// rules_global.owner_lock point 7), so all five chips show.
const SEEDS = {
  seller: `
    const shopId = await openFreshShop();
    const { CAPABILITIES } = await import("./src/sync/capabilities.js");
    await rememberShopAccounts([shopId], { userId: "u-1", role: "salesperson", capabilities: CAPABILITIES, limits: {}, planId: "test" }, { replace: true });
    const { writeStoredSellers } = await import("./src/sync/sellerList.js");
    await writeStoredSellers(db, { shared: true, sellers: [{ userId: "c3", name: "Kofi Boateng", pinSet: false }, { userId: "c4", name: "Ama Owusu", pinSet: false }] });
    const sellingAs = await import("./src/sync/sellingAs.js");
    sellingAs.chooseSeller({ userId: "c3", name: "Kofi Boateng" }, shopId);
    await recordCashSale({ amountPesewas: 1234500, cashReceivedPesewas: 1234500 });
    sellingAs.chooseSeller({ userId: "c4", name: "Ama Owusu" }, shopId);
    await recordCashSale({ amountPesewas: 2000, cashReceivedPesewas: 2000 });
    await recordExpense({ amountPesewas: 500, paidAmountPesewas: 500, category: "transport", paidWith: "cash" });
  `
};

const text = (app) => app.evaluate("document.body.innerText");
const shows = (app, re, what) => waitFor(async () => re.test(await text(app)), what);

async function fits(app, where) {
  const measured = await app.measure();
  assert.ok(measured.scrollWidth <= measured.innerWidth, `${where}: no sideways scroll`);
  assert.deepEqual(measured.controls.filter((control) => control.overflow).map((control) => control.text || control.label), [], `${where}: nothing cut off`);
  const chips = measured.controls.filter((control) => /^(All|Sold|Spent|Credit|Mine)$/.test(control.text));
  assert.deepEqual(chips.map((chip) => chip.text), ["All", "Sold", "Spent", "Credit", "Mine"], `${where}: the five chips`);
  assert.deepEqual(chips.filter((chip) => chip.height < 47.5 || chip.lines !== 1 || chip.right > measured.innerWidth).map((chip) => chip.text), [], `${where}: 48px, one line, on screen`);
  assert.equal(new Set(chips.map((chip) => Math.round(chip.top))).size, 1, `${where}: one row`);
}

test("24 Mine and Sold by at 360 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      const where = `${width}px`;
      await app.open("seller", width, height);
      // The app opens on Sell (layout_v2 point 2); 24 is opened from Home (the Home slot, the sidebar's Home row on wide).
      await app.toHome();
      await app.click("^(See all|Today’s transactions)$");
      await shows(app, /Sold by Kofi Boateng/, `${where}: the tags`);
      await shows(app, /Sold by Ama Owusu/, `${where}: both tags`);
      await fits(app, `${where} All`);

      // Ama is selling (the seed's last choice): Mine is her sale and its money only.
      assert.match(await text(app), /12,345\.00/, `${where}: Kofi’s sale under All`);
      await app.click("^Mine$");
      await waitFor(async () => !/Sold by Kofi/.test(await text(app)), `${where}: Kofi’s row gone`);
      await shows(app, /Sold by Ama Owusu/, `${where}: Ama’s row`);
      assert.doesNotMatch(await text(app), /12,34\d\.\d\d/, `${where}: none of Kofi’s money`);
      assert.match(await app.evaluate(`document.querySelector('[data-summary="money-in"]').innerText`), /20\.00/, `${where}: Money in follows Mine`);
      await fits(app, `${where} Mine`);
    }
  });
});
