import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wiring 91 in real Edge at 360 and 1280: the amber note at the top of a salesperson's Home, 17px text,
// Got it 48px or taller and never stretched across a wide page; Got it removes it.

const seeds = {
  note: `
    const shopId = await openFreshShop();
    const shops = await import("./src/db/shops.js");
    const parked = await shops.createShop("");
    await shops.parkShop(parked.id, { items: 12, sales: 34 });
    await becomeRole(shopId, "salesperson");
  `
};

test("91 at 360 and 1280: the note on a salesperson's Home and Got it", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      await app.open("note", width, height);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-local-records-note]") && !!document.querySelector('[data-block="money-in"]')`), `the note at ${width}px`);
      const look = await app.evaluate(`(() => {
        const note = document.querySelector("[data-local-records-note]");
        const button = note.querySelector("button").getBoundingClientRect();
        return {
          text: note.querySelector("p").textContent,
          size: parseFloat(getComputedStyle(note.querySelector("p")).fontSize),
          height: button.height,
          buttonWidth: button.width,
          above: note.getBoundingClientRect().bottom <= document.querySelector('[data-block="money-in"]').getBoundingClientRect().top,
          overflow: document.documentElement.scrollWidth - window.innerWidth
        };
      })()`);
      assert.equal(look.text, "This phone keeps 12 items and 34 sales from before. Only the shop’s owner can see them.");
      assert.ok(look.size >= 17, `text 17px or larger at ${width}px (${look.size})`);
      assert.ok(look.height >= 48, `Got it 48px or taller at ${width}px (${look.height})`);
      if (width >= 1024) assert.ok(look.buttonWidth <= 240.5, `Got it is not stretched (${look.buttonWidth})`);
      assert.ok(look.above, `above Money in at ${width}px`);
      assert.ok(look.overflow <= 0, `no sideways scroll at ${width}px`);
      await app.click("^Got it$");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-local-records-note]")`), `the note gone at ${width}px`);
    }
  });
});
