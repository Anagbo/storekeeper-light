import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wiring 91 in real Edge at 360 and 1280 (V2, 18 Dec 2026): the amber note is drawn at the top of a salesperson's
// landing Sell page (15 with no item, 20 with items) above the Items/Amount switch, and on Home too. 17px text,
// Got it 48px or taller and never stretched across a wide page; Got it removes it from Sell and Home for good.

const park = `
    const shops = await import("./src/db/shops.js");
    const parked = await shops.createShop("");
    await shops.parkShop(parked.id, { items: 12, sales: 34 });
`;
const seeds = {
  note: `
    const shopId = await openFreshShop();
    ${park}
    await becomeRole(shopId, "salesperson");
  `,
  noteItems: `
    const shopId = await openFreshShop();
    const products = await import("./src/db/products.js");
    await products.createProduct({ name: "Milo", sellingPricePesewas: 500 });
    ${park}
    await becomeRole(shopId, "salesperson");
  `,
  owner: `
    const shopId = await openFreshShop();
    ${park}
  `
};

const NOTE = "[data-local-records-note]";
const SWITCH = '[role="radiogroup"]';

const look = (app) => app.evaluate(`(() => {
  const note = document.querySelector(${JSON.stringify(NOTE)});
  const group = document.querySelector(${JSON.stringify(SWITCH)});
  if (!note || !group) return null;
  const button = note.querySelector("button").getBoundingClientRect();
  const bar = document.querySelector("[data-sell-stack], [data-next-bar]");
  const noteBox = note.getBoundingClientRect();
  return {
    text: note.querySelector("p").textContent,
    size: parseFloat(getComputedStyle(note.querySelector("p")).fontSize),
    height: button.height,
    buttonWidth: button.width,
    above: noteBox.bottom <= group.getBoundingClientRect().top,
    inBar: !!note.closest("[data-sell-stack], [data-next-bar]"),
    sticky: getComputedStyle(note).position === "sticky" || getComputedStyle(note).position === "fixed",
    barClear: !bar || noteBox.bottom <= bar.getBoundingClientRect().top || noteBox.top >= bar.getBoundingClientRect().bottom,
    overflow: document.documentElement.scrollWidth - window.innerWidth
  };
})()`);

const WORDS = "This phone keeps 12 items and 34 sales from before. Only the shop’s owner can see them.";

test("91 on the landing Sell page (15 and 20) at 360 and 1280: above the switch, not in the bar, Got it removes it everywhere", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const caseName of ["note", "noteItems"]) {
      for (const [width, height] of [[360, 740], [1280, 800]]) {
        await app.open(caseName, width, height);
        await waitFor(() => app.evaluate(`!!document.querySelector(${JSON.stringify(NOTE)}) && !!document.querySelector(${JSON.stringify(SWITCH)})`), `the note on Sell (${caseName}) at ${width}px`);
        const shown = await look(app);
        assert.equal(shown.text, WORDS);
        assert.ok(shown.size >= 17, `text 17px or larger at ${width}px (${shown.size})`);
        assert.ok(shown.height >= 48, `Got it 48px or taller at ${width}px (${shown.height})`);
        if (width >= 1024) assert.ok(shown.buttonWidth <= 240.5, `Got it is not stretched (${shown.buttonWidth})`);
        assert.ok(shown.above, `above the Items/Amount switch at ${width}px (${caseName})`);
        assert.equal(shown.inBar, false, "not inside the pinned bar");
        assert.equal(shown.sticky, false, "never sticky");
        assert.ok(shown.barClear, `does not overlap the bar at ${width}px`);
        assert.ok(shown.overflow <= 0, `no sideways scroll at ${width}px`);
        // Home shows it too.
        await app.toHome();
        await waitFor(() => app.evaluate(`!!document.querySelector(${JSON.stringify(NOTE)}) && !!document.querySelector('[data-block="money-in"]')`), `the note on Home at ${width}px`);
        const home = await app.evaluate(`document.querySelector(${JSON.stringify(NOTE)}).getBoundingClientRect().bottom <= document.querySelector('[data-block="money-in"]').getBoundingClientRect().top`);
        assert.ok(home, `above Money in at ${width}px`);
        await app.toSell();
        await waitFor(() => app.evaluate(`!!document.querySelector(${JSON.stringify(NOTE)})`), "the note back on Sell");
        await app.click("^Got it$");
        await waitFor(() => app.evaluate(`!document.querySelector(${JSON.stringify(NOTE)})`), `the note gone from Sell at ${width}px`);
        await app.toHome();
        await waitFor(() => app.evaluate(`!!document.querySelector('[data-block="money-in"]')`), "Home");
        assert.equal(await app.evaluate(`!document.querySelector(${JSON.stringify(NOTE)})`), true, "gone from Home too");
        // "Gone after a restart" is checked in localRecordsNote.test.js (the Edge harness's reload re-opens setup).
      }
    }
  });
});

test("91 is not drawn on Sell for an owner", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    await app.open("owner", 360, 740);
    await app.toSell();
    await waitFor(() => app.evaluate(`!!document.querySelector(${JSON.stringify(SWITCH)}) || !!document.querySelector("[data-owner-needs-items]")`), "Sell");
    assert.equal(await app.evaluate(`!document.querySelector(${JSON.stringify(NOTE)})`), true);
  });
});
