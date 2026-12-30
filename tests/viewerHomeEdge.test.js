import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor } from "./helpers/edgeApp.js";
import { homeOf, homeStands, withViewerApp } from "./helpers/viewerShopsApp.js";

// Home of the owner who may only look, used as he does (rules_global.view_only_owner point 6): the period, the shop, the
// eye, and the name at the top. How his shops load and the profit switch: viewerShopsEdge.test.js.

const LONG_NAME = "Kwabena Ofori-Atta and Daughters Wholesale Provisions";
const TOP = `document.querySelector("header")?.textContent ?? ""`;
const figure = async (app, card) => (await homeOf(app)).cards.find(([name]) => name === card)?.[2];
const choose = async (app, current, wanted) => {
  await app.click(`${current}$`);
  await waitFor(() => app.evaluate(`(() => { const option = [...document.querySelectorAll("[role=option]")].find((el) => el.textContent.trim() === ${JSON.stringify(wanted)}); if (!option) return false; option.click(); return true; })()`), `the option ${wanted}`);
  await sleep(200);
};

test("his Home: opens on All shops and this month; a row or the dropdown opens a shop for every page; the period and the eye are remembered", { skip: !browser, timeout: 300_000 }, async () => {
  await withViewerApp({ two: { shops: 2 }, one: { shops: 1 }, costless: { shops: 2, costless: [1] }, empty: { shops: 2, items: 0 } }, async (app) => {
    await app.open("two", 412, 915);
    await homeStands(app);
    const all = await homeOf(app);
    assert.deepEqual(all.cards, [["sales", "Sales", "₵1,240,829.00"], ["profit", "Profit from items", "₵249,157.00"], ["stock", "Stock", "₵2,232.00"]]);
    assert.match(await app.evaluate(TOP), /^All shops/);
    assert.equal(await app.evaluate(`document.querySelector("[data-periods] [aria-pressed=true], [data-periods] [aria-checked=true]").textContent`), "This month");
    await waitFor(async () => /Undone and changed2 this month/.test((await homeOf(app)).text), "the undone sale of each shop");

    // A tap on a row: that shop here, and on every other page.
    await app.click("^Kwabena");
    await waitFor(async () => (await figure(app, "sales")) === "₵6,241.00", "the figures of the second shop", 20_000);
    await homeStands(app);
    assert.equal((await homeOf(app)).shops.length, 0, "one shop: no list of shops");
    assert.match(await app.evaluate(TOP), new RegExp(`^${LONG_NAME}`));
    await app.tab("Owed");
    assert.match(await app.evaluate(TOP), new RegExp(`^${LONG_NAME}`));
    await app.tab("Home");
    await homeStands(app);
    assert.equal(await figure(app, "sales"), "₵6,241.00", "he comes back to what he chose");
    await choose(app, LONG_NAME, "All shops");
    await homeStands(app);
    assert.deepEqual((await homeOf(app)).cards, all.cards);

    // The period he chose is there at the next start; All shops is where he starts.
    await app.click("^Today$");
    await app.click("^Hide amounts$");
    await homeStands(app);
    await app.reload();
    await homeStands(app);
    assert.equal(await app.evaluate(`document.querySelector("[data-periods] [aria-pressed=true], [data-periods] [aria-checked=true]").textContent`), "Today");
    assert.match(await app.evaluate(TOP), /^All shops/);
    const hidden = await homeOf(app);
    assert.doesNotMatch(hidden.text, /₵\d/, "the eye hides every amount");
    assert.match(hidden.text, /4 sales/, "how many sales there are stays, as on My money");

    await app.open("one", 412, 915);
    await homeStands(app);
    assert.equal(await app.evaluate(`document.querySelectorAll("main [aria-haspopup=listbox]").length`), 0, "one shop: no dropdown");
    assert.match(await app.evaluate(TOP), /^Madina/);

    // One kind for the whole screen, decided by the shop without costs.
    await app.open("costless", 412, 915);
    await homeStands(app);
    const estimated = await homeOf(app);
    assert.deepEqual(estimated.cards.map(([, label]) => label), ["Sales", "Estimated profit", "Stock"]);
    assert.equal(estimated.cards[2][2], "24 items");
    assert.match(estimated.text, /Estimated profit₵/, "the rows have the same kind");

    await app.open("empty", 412, 915);
    await homeStands(app);
    assert.deepEqual((await homeOf(app)).cards.map(([, , amount]) => amount), ["₵0.00", "₵0.00", "0 items"]);
  });
});
