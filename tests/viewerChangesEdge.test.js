import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor } from "./helpers/edgeApp.js";
import { SIZES } from "./helpers/roleWalk.js";
import { changesAtSizes, expectedKinds, openChanges, PAGE } from "./helpers/viewerChangesWalk.js";
import { still } from "./helpers/viewerPages.js";
import { homeStands, withViewerApp } from "./helpers/viewerShopsApp.js";

// The other half: viewerChangesWideEdge.test.js.
test("Undone and changed on the phone and beside the rail: every kind of row, long names, seven figures, 0, 8, 9 and 60 rows", { skip: !browser, timeout: 600_000 }, () => changesAtSizes(SIZES.filter(([width]) => width < 1280)));

const LONG_NAME = "Kwabena Ofori-Atta and Daughters Wholesale Provisions";
const kinds = async (app) => (await app.evaluate(PAGE)).kinds;

test("the period and the shop are those of Home; another one starts at eight again; Back returns to Home; the words of the rows", { skip: !browser, timeout: 300_000 }, async () => {
  const switched = [["profit_off", 4]];
  await withViewerApp({ each: { shops: 2, each: true, switched }, off: { shops: 2, each: true, switched, profit: false }, old: { shops: 2, oldServer: true } }, async (app) => {
    await app.open("each", 412, 915);
    await openChanges(app);
    await app.click("^Show more$");
    await waitFor(async () => (await kinds(app)).length === expectedKinds(true).length - 1, "every row");
    const { words, text } = await app.evaluate(PAGE);
    const row = (tag, index = 0) => words.filter((word) => word.tag === tag)[index];
    assert.deepEqual(row("Payment undone"), { ...row("Payment undone"), what: "Nana Akosua Agyeiwaa Boatemaa Owusu-Ansah", values: "₵1,234,567.00 →₵0.00" });
    assert.equal(row("Sale undone").what, "2 × Item 01");
    assert.equal(row("Delivery corrected").values, "50 →45");
    assert.equal(row("Delivery removed").values, "20 →0");
    assert.equal(row("Stock counted").values, "61 →59");
    assert.match(text, /Damaged/);
    assert.match(row("Price changed").what, / · Wholesale$/);
    assert.equal(row("Price changed").values, "→₵950.00", "a first level price has no value before");
    assert.equal(row("Item deleted").values, "");
    assert.match(text, /All shops · Kofi Asante/, "his switch is of all shops");
    assert.doesNotMatch(text, /renamed/);

    // Another period: eight again. The list before stays, marked busy, until that of today is read.
    await app.click("^Today$");
    await waitFor(async () => (await kinds(app)).length === 8 && await app.evaluate(`document.querySelector("main [aria-pressed=true], main [aria-checked=true]")?.textContent.trim() === "Today" && !document.querySelector("main [aria-busy=true]")`), "eight rows of today");
    assert.equal((await app.evaluate(PAGE)).days, 0, "one day has no headings");

    // The other shop: its own row and his switch, and Back goes to Home, which shows the same shop and period.
    await app.click("All shops$");
    await waitFor(() => app.evaluate(`(() => { const option = [...document.querySelectorAll("[role=option]")].find((el) => el.textContent.trim() === ${JSON.stringify(LONG_NAME)}); if (!option) return false; option.click(); return true; })()`), "the other shop");
    await waitFor(async () => JSON.stringify(await kinds(app)) === JSON.stringify(["profitOff", "saleUndone"]), "the rows of the other shop", 20_000);
    await app.click("^Back$");
    await homeStands(app);
    assert.match(await app.evaluate(`document.querySelector("header").textContent`), new RegExp(`^${LONG_NAME}`));
    await waitFor(() => app.evaluate(`/2 today/.test(document.querySelector("[data-viewer-changes]").textContent)`), "the same number on Home");

    // A stock expense whose lines have no price: Today’s transactions shows its own total, and nothing broken.
    await app.open("off", 412, 915);
    await homeStands(app);
    await app.openMenu();
    await app.click("^Today’s transactions");
    await still(app);
    const today = await app.evaluate(`document.querySelector("main").textContent`);
    assert.match(today, /₵77\.00/);
    assert.doesNotMatch(today, /NaN|undefined/);

    // An older server: what the records say is there.
    await app.open("old", 412, 915);
    assert.equal(await openChanges(app), 2);
    assert.deepEqual(await kinds(app), ["saleUndone", "saleUndone"]);
  });
});
