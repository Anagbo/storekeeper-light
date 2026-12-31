import assert from "node:assert/strict";
import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { GOOD_LAYOUT, layoutOf, openWalk, SIZES, sizeName } from "./helpers/roleWalk.js";
import { homeStands, picture, withViewerApp } from "./helpers/viewerShopsApp.js";

// Home of the owner who may only look, No profit yet, at every size: every shop so, one of two so, none so. The rule:
// noProfitYet.test.js. Pictures: $env:VIEWER_PICTURES = "<folder>".
const CASES = {
  all: { shops: 2, costless: [0, 1] },
  mixed: { shops: 2, costless: [1] },
  none: { shops: 2 }
};
// He can add nothing, so he is not asked to (31 Dec 2026): the first words of the owner's line alone.
const WORDS = "No profit yet";
const LOOK = `(() => {
  const card = document.querySelector("[data-viewer-card=profit]");
  const boxes = [...document.querySelectorAll("[data-viewer-card]")].map((el) => el.getBoundingClientRect());
  return {
    figure: card.querySelector("[data-viewer-figure]")?.textContent ?? null,
    lines: [...card.querySelectorAll("p")].map((line) => line.textContent),
    // The profit of each shop: the second figure of its row (the table), or the line with the word profit (the list).
    rows: [...document.querySelectorAll("[data-shop-row]")].map((row) => (row.matches("tr") ? row.children[2] : [...row.querySelectorAll("span")].find((el) => /profit$|^Profit from items$/.test(el.textContent)).nextElementSibling).textContent),
    sameHeight: boxes.every(({ height }) => Math.abs(height - boxes[0].height) <= 1)
  };
})()`;
const EXPECTED = {
  all: { figure: null, lines: [WORDS], rows: ["–", "–"] },
  // Estimated: the profit of its items, 246,925.00, less 25.00 for transport.
  mixed: { figure: "₵246,900.00", rows: ["₵246,900.00", "–"] },
  none: { figure: "₵249,157.00", rows:["₵246,925.00", "₵2,232.00"] }
};

test("the viewer’s Home: the words in the card and a dash for such a shop, whole at every size", { skip: !browser, timeout: 300_000 }, async () => {
  await withViewerApp(CASES, async (app) => {
    for (const name of Object.keys(CASES)) {
      for (const size of SIZES) {
        const where = `${name}, ${sizeName(size)}`;
        await openWalk(app, name, size);
        await homeStands(app);
        const { figure, lines, rows, sameHeight } = await app.evaluate(LOOK);
        const wanted = EXPECTED[name];
        assert.deepEqual(rows, wanted.rows, where);
        assert.doesNotMatch(await app.evaluate("document.body.innerText"), /Add what you paid/, where);
        if (name === "all") assert.deepEqual({ figure, lines }, { figure: wanted.figure, lines: wanted.lines }, where);
        // The amount in the card is the sum of the rows that have one.
        else assert.deepEqual([figure, lines.includes(WORDS)], [wanted.figure, false], `${where}: the amount in the card`);
        if (size[0] >= 768) assert.ok(sameHeight, `${where}: cards of one height`);
        assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, where);
        if (name !== "none") await picture(app, `viewer-home-no-profit-${name}-${sizeName(size).replace(" ", "-")}`);
      }
    }
  });
});
