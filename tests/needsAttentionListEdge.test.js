import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.needs_attention_list point 8, real Edge, 340, 768, 1032, 1280 (sidebar open and folded) and 1440px
// with very long item names (one of them without a space): nothing overflows, the tag is whole, See low stock is 48px
// or taller and 160 to 240px wide on wide.
// The total sits right after the words Needs attention, phone and wide.
// rules_global.small_fixes_221 point 5: on wide See low stock is at the right of the title row, and the items are
// white boxes over the whole card: three equal columns when each gets 230px, otherwise one per line, never two and
// one; one or two items keep a column's width. The phone keeps plain rows one under the other, the button below.
// NEEDS_ATTENTION_SHOTS_DIR=<folder> saves the pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.NEEDS_ATTENTION_SHOTS_DIR;
const LONG = "Tyre 265/65R17 all terrain reinforced sidewall with white lettering for heavy pickup trucks and vans";
const UNBROKEN = "W".repeat(140);

const seeds = {
  pair: `await openFreshShop();
  const { currentShopDatabase } = await import("./src/db/db.js");
  const add = (id, name) => currentShopDatabase().products.add({ id, name, unit: "piece", onHandMilli: 0, lowStockAtMilli: 5000, active: true, trackStock: true, defaultPricePesewas: 500, createdAt: 1, updatedAt: 1 });
  await add("a", ${JSON.stringify(LONG)});
  await add("b", "Bread");`,
  owner: `await openFreshShop();
  const { currentShopDatabase } = await import("./src/db/db.js");
  const add = (id, name, unit, onHandMilli, lowStockAtMilli) => currentShopDatabase().products.add({ id, name, unit, onHandMilli, lowStockAtMilli, active: true, trackStock: true, defaultPricePesewas: 500, createdAt: 1, updatedAt: 1 });
  await add("a", ${JSON.stringify(LONG)}, "piece", 0, 5000);
  await add("b", ${JSON.stringify(UNBROKEN)}, "kg", 1234500, 9999000);
  await add("c", "Bread", "piece", 4000, 5000);
  await add("d", "Milk", "piece", 5000, 5000);`,
  single: `await openFreshShop();
  const { currentShopDatabase } = await import("./src/db/db.js");
  await currentShopDatabase().products.add({ id: "a", name: ${JSON.stringify(LONG)}, unit: "piece", onHandMilli: 0, lowStockAtMilli: 5000, active: true, trackStock: true, defaultPricePesewas: 500, createdAt: 1, updatedAt: 1 });`
};

// The card as drawn: its box, each row's name and tag, and what sticks out of the card.
const LOOK = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height, top: r.top, bottom: r.bottom }; };
  const card = document.querySelector("main [data-stock-notice]");
  return {
    scrollWidth: document.documentElement.scrollWidth, innerWidth,
    card: box(card),
    list: box(card.querySelector("ul")),
    title: box(card.querySelector("h2")),
    outside: [...card.querySelectorAll("*")].filter((el) => !el.closest("[data-stock-name]") && el.getClientRects().length && el.getBoundingClientRect().right > card.getBoundingClientRect().right + 0.5).length,
    total: { ...box(card.querySelector("[data-stock-total]")), text: card.querySelector("[data-stock-total]").textContent },
    button: box(card.querySelector("button")),
    rows: [...card.querySelectorAll("[data-stock-row]")].map((row) => {
      const name = row.querySelector("[data-stock-name]");
      const tag = row.querySelector("[data-stock-chip]");
      return { height: box(row).height, left: box(row).left, right: box(row).right, width: box(row).width, top: row.getBoundingClientRect().top, bottom: row.getBoundingClientRect().bottom, fill: getComputedStyle(row).backgroundColor, name: { ...box(name), cut: name.scrollWidth > name.clientWidth || name.scrollHeight > name.clientHeight, ellipsis: getComputedStyle(name).textOverflow, clamp: getComputedStyle(name).webkitLineClamp, lines: Math.round(name.clientHeight / parseFloat(getComputedStyle(name).lineHeight)), size: parseFloat(getComputedStyle(name).fontSize) }, tag: { ...box(tag), text: tag.textContent, size: parseFloat(getComputedStyle(tag).fontSize), whole: tag.scrollWidth <= tag.clientWidth } };
    })
  };
})()`;

const WHITE = "rgb(255, 255, 255)";

// Home at a width, the card measured. folded: the 300px sidebar folded to its strip (the choice is kept on the
// device, so the folded cases come last).
async function cardAt(app, seed, width, height, folded = false) {
  await app.open(seed, width, height);
  await app.toHome();
  await waitFor(() => app.evaluate(`!!document.querySelector("main [data-stock-notice]")`), `${width}: the card`);
  if (folded) await app.click("^Collapse menu$");
  await sleep(300);
  return app.evaluate(LOOK);
}

// The boxes over the whole list: one row of equal columns, or one per line.
const oneRow = (look) => look.rows.every((row) => Math.abs(row.top - look.rows[0].top) < 0.5);
const stacked = (look) => look.rows.every((row, index) => (index === 0 || row.top >= look.rows[index - 1].bottom) && Math.abs(row.width - look.list.width) < 1);
const column = (look) => (look.list.width - 16) / 3;

test("340 to 1440px: very long item names, nothing overflows; three boxes in one row or stacked, never two and one", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds, env: ENV }, async (app) => {
    let openCard = 0;
    for (const [width, height, folded] of [[340, 740], [768, 1024], [1032, 800], [1280, 800], [1440, 900], [1280, 800, true]]) {
      const wide = width > 340;
      const at = `${width}${folded ? " folded" : ""}`;
      const look = await cardAt(app, "owner", width, height, folded);
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true });
        const { data } = await app.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(`${SHOTS}/needs-attention-${at.replace(" ", "-")}.png`, Buffer.from(data, "base64"));
      }
      if (width === 1280 && !folded) openCard = look.card.width;
      if (folded) assert.ok(look.card.width > openCard, `${at}: the folded sidebar gives the card more room (${look.card.width}px, was ${openCard}px)`);
      assert.ok(look.scrollWidth <= look.innerWidth, `${width}: the page is not wider than the screen`);
      assert.ok(look.card.right <= look.innerWidth, `${width}: the card is inside the screen`);
      assert.equal(look.outside, 0, `${width}: nothing sticks out of the card`);
      assert.equal(look.total.text, "4", `${width}: the total`);
      const gap = look.total.left - look.title.right;
      assert.ok(gap >= 4 && gap <= 16 && look.total.top < look.title.bottom && look.total.bottom > look.title.top, `${at}: the total right after the title, on its line (${gap}px)`);
      if (wide) assert.ok(look.total.right <= look.button.left + 0.5 && look.card.right - look.button.right <= 20 && look.button.bottom <= look.list.top + 0.5, `${at}: See low stock at the card's right, above the boxes`);
      else assert.ok(look.button.top >= look.list.bottom, `${at}: the button under the rows`);
      if (wide) assert.ok(look.card.width - look.list.width <= 40, `${at}: the boxes have the card's width (${look.list.width}px of ${look.card.width}px)`);
      assert.deepEqual(look.rows.map((row) => row.tag.text), ["None left", "1234.5 kg left", "4 left"], `${width}: three rows in order`);
      for (const [index, row] of look.rows.entries()) {
        assert.ok(wide ? row.height >= 48 && row.height < 60 : row.height < 40, `${width}: row ${index}: its height (${row.height}px)`);
        assert.equal(row.fill === WHITE, wide, `${width}: row ${index}: a white box on wide only (${row.fill})`);
        assert.ok(row.tag.right <= row.right + 0.5 && row.right <= look.card.right + 0.5, `${width}: row ${index}: the tag stays in its row`);
        assert.ok(row.tag.whole && row.name.right <= row.tag.left + 0.5, `${width}: row ${index}: the tag is whole, beside the name`);
        assert.ok(row.name.size >= 17 && row.tag.size >= 17, `${width}: row ${index}: 17px`);
        if (wide) assert.equal(row.name.clamp, "2", `${width}: row ${index}: two lines at most, then an ellipsis`);
        else assert.equal(row.name.ellipsis, "ellipsis");
        assert.ok(row.name.lines <= (wide ? 2 : 1), `${width}: row ${index}: ${row.name.lines} lines`);
      }
      assert.ok(look.rows[1].name.cut, `${width}: the longest name is cut`);
      assert.ok(look.button.height >= 48, `${width}: the button is ${look.button.height}px`);
      if (width > 340) assert.ok(look.button.width >= 160 && look.button.width <= 240, `${width}: the button is ${look.button.width}px wide`);
      if (!wide) assert.ok(look.rows.every((row, index) => index === 0 || row.top >= look.rows[index - 1].bottom), `${width}: the rows are under each other`);
      if (width === 768) assert.ok(stacked(look), `${at}: one box per line, each the card's width (${look.rows.map((row) => `${row.width}px at ${row.top}`).join(", ")})`);
      if (width >= 1032) {
        assert.ok(oneRow(look) && look.rows.every((row) => row.width >= 229.5 && Math.abs(row.width - column(look)) < 1), `${at}: three equal boxes in one row (${look.rows.map((row) => `${row.width}px at ${row.top}`).join(", ")})`);
        assert.ok(Math.abs(look.rows[0].left - look.list.left) < 1 && Math.abs(look.rows[2].right - look.list.right) < 1, `${at}: they use the whole width`);
      }
    }
  });
});

test("one or two items keep a column's width when three would fit, and stack at 768px", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds, env: ENV }, async (app) => {
    for (const [seed, count] of [["single", 1], ["pair", 2]]) {
      for (const [width, height] of [[768, 1024], [1032, 800], [1280, 800], [1440, 900]]) {
        const at = `${seed} ${width}`;
        const look = await cardAt(app, seed, width, height);
        assert.equal(look.rows.length, count, at);
        if (width === 768) assert.ok(stacked(look), `${at}: full width, one per line`);
        else assert.ok(oneRow(look) && look.rows.every((row) => Math.abs(row.width - column(look)) < 1), `${at}: a column's width (${look.rows.map((row) => row.width).join(", ")} of ${look.list.width}px)`);
        const [row] = look.rows;
        assert.equal(row.tag.text, "None left");
        assert.ok(row.tag.whole && row.tag.right <= row.right + 0.5 && row.name.lines <= 2, `${at}: the tag is whole, the name two lines at most`);
        if (width !== 768 && seed === "single") assert.ok(row.name.cut && row.name.lines === 2, `${at}: the long name takes two lines and is cut`);
        assert.equal(look.outside, 0, `${at}: nothing sticks out of the card`);
        assert.ok(look.scrollWidth <= look.innerWidth, `${at}: the page is not wider than the screen`);
      }
    }
  });
});
