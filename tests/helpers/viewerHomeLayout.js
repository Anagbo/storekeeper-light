import assert from "node:assert/strict";
import { GOOD_LAYOUT, layoutOf, openWalk, sizeName } from "./roleWalk.js";
import { homeOf, homeStands, picture, withViewerApp } from "./viewerShopsApp.js";

// Home of the owner who may only look (rules_global.view_only_owner point 6) at the sizes given: one, two and six shops,
// with and without profit, an amount of seven figures and a long shop name. Two files share it (the phone and the rail,
// the sidebar), so that they run side by side.

const CASES = {
  one: { shops: 1 },
  two: { shops: 2 },
  "two-no-profit": { shops: 2, profit: false },
  six: { shops: 6, items: 40 },
  "six-no-profit": { shops: 6, items: 40, profit: false }
};
const LONG_NAME = "Kwabena Ofori-Atta and Daughters Wholesale Provisions";

// The cards: one under the other on the phone, on wide side by side, equally wide and high, the row filled. The amounts
// of the page: on one line, whole, inside their card.
const MEASURE = `(() => {
  const box = (el) => { const { left, right, top, bottom, width, height } = el.getBoundingClientRect(); return { left, right, top, bottom, width, height }; };
  const cards = [...document.querySelectorAll("[data-viewer-card]")];
  const holder = box(document.querySelector("[data-viewer-cards]"));
  const amounts = [...document.querySelectorAll("[data-viewer-figure], [data-shop-row] .tabular-nums")].map((el) => ({ el, inside: box(el.closest("[data-viewer-card], [data-shop-row]")) }));
  const texts = [...document.querySelectorAll("main *")].filter((el) => el.getClientRects().length && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()));
  return {
    cards: cards.map(box), holder,
    outside: amounts.filter(({ el, inside }) => el.getBoundingClientRect().right > inside.right + 0.5 || el.getBoundingClientRect().left < inside.left - 0.5 || el.scrollWidth > el.clientWidth + 1).map(({ el }) => el.textContent),
    small: [...new Set(texts.filter((el) => parseFloat(getComputedStyle(el).fontSize) < 17 && !el.closest(".text-helper")).map((el) => el.textContent))],
    rows: [...document.querySelectorAll("[data-shop-row]")].map((row) => box(row).height),
    firstFigureEnds: (() => { const table = document.querySelector("table[data-viewer-shops]"); return table ? (box(table.querySelectorAll("thead th")[1]).right - box(table).left) / box(table).width : null; })(),
    period: [...document.querySelectorAll("[data-periods] button")].map(box),
    dropdown: document.querySelector("[data-period-choice] [aria-haspopup=listbox]") ? box(document.querySelector("[data-period-choice] [aria-haspopup=listbox]")) : null
  };
})()`;

export async function homeAtSizes(sizes) {
  await withViewerApp(CASES, async (app) => {
    for (const [name, { shops, profit = true }] of Object.entries(CASES)) {
      for (const size of sizes) {
        const where = `${name}, ${sizeName(size)}`;
        const wide = size[0] >= 768;
        await openWalk(app, name, size);
        await homeStands(app);
        const home = await homeOf(app);
        assert.deepEqual(home.cards.map(([card]) => card), profit ? ["sales", "profit", "stock"] : ["sales", "stock"], where);
        assert.equal(home.shops.length, shops === 1 ? 0 : Math.min(shops, 5), `${where}: a row for each shop, five before Show more`);
        if (shops > 1) assert.deepEqual(home.shops[1], [LONG_NAME, "Updated TIME"], `${where}: the whole name`);
        if (!profit) assert.doesNotMatch(home.text, /profit/i, where);
        assert.deepEqual(home.heads, !wide || shops === 1 ? [] : ["Shop", "Sales", ...(profit ? ["Profit from items"] : []), "Stock"], where);

        assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, where);
        const seen = await app.evaluate(MEASURE);
        assert.deepEqual([seen.outside, seen.small], [[], []], where);
        const near = (a, b) => Math.abs(a - b) <= 1;
        if (wide) {
          assert.ok(seen.cards.every((card) => near(card.top, seen.cards[0].top) && near(card.width, seen.cards[0].width) && near(card.height, seen.cards[0].height)), `${where}: equal cards in one row`);
          assert.ok(near(seen.cards.at(-1).right, seen.holder.right), `${where}: the row is filled`);
          if (shops > 1) assert.ok(seen.dropdown && near(seen.dropdown.bottom, seen.period[0].bottom), `${where}: period and shop in one row`);
        } else {
          assert.ok(seen.cards.every((card) => near(card.width, seen.holder.width)), `${where}: one card per line`);
        }
        assert.ok(seen.rows.every((height) => height >= 56), `${where}: rows of 56px`);
        // The figures are spread over the table: the first ends well before its right half is over.
        if (wide && shops > 1) assert.ok(seen.firstFigureEnds < 0.72, `${where}: the columns are spread, Sales ends at ${seen.firstFigureEnds}`);
        await picture(app, `home-${name}-${sizeName(size).replace(" ", "-")}`);
        if (shops === 6) {
          await app.click("^Show more$");
          await homeStands(app);
          assert.equal((await homeOf(app)).shops.length, 6, where);
          await picture(app, `home-${name}-${sizeName(size).replace(" ", "-")}-end`, { end: true });
        }
      }
    }
  });
}
