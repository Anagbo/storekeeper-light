import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// SLOW tier. The cards of the Owed list 32 (owner, 28 Dec 2026) in real Edge at 340, 360, 768 and 1280px: the name and
// the amount on one line; under them the due tag, then the pale price level tag, at the left; nothing overflows and
// every due tag starts at the same edge.
const LONG = "Kwabena Asamoah-Boateng Of Adum Market R";
const NORTH = "Distributors of the northern region";
const due = (days) => (days === null ? '""' : `new Date(Date.now() + ${days} * 86400000).toISOString().slice(0, 10)`);
const person = (name, amount, days, start = "", allowed = null) => `{
  await recordCreditSale({ name: ${JSON.stringify(name)}, amountPesewas: ${amount}, dueDate: ${due(days)}, customerPriceLevelId: ${JSON.stringify(start)} || undefined, now: Date.now() - 86400000 * 40 });
  const found = (await db.customers.toArray()).find((one) => one.name === ${JSON.stringify(name)});
  if (${JSON.stringify(allowed)}) await db.customers.update(found.id, { allowedPriceLevelIds: ${JSON.stringify(allowed)} });
}`;
const SEEDS = {
  owed: `
  const shopId = await openFreshShop();
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await db.priceLevels.bulkAdd([level("base", null, 0, true), level("w", "Wholesale", 1), level("d", "Distributor", 2), level("n", ${JSON.stringify(NORTH)}, 3)]);
  ${person(LONG, 9999999, -3, "w", ["w", "d"])}
  ${person("Ama", 500, 2, "d")}
  ${person("Adwoa Serwaa", 1000, -10, "n", ["n", "w"])}
  ${person("Esi", 700, 15)}
  ${person("Kofi", 300, null, "w")}
  ${person("Yaw", 200, null)}`
};
// What each card's second line reads: the due tag (a pattern, the dates move), then the level and its "+1".
const EXPECTED = {
  [LONG]: { due: /^Late [34] days$/, level: "Wholesale", more: "+1", amount: "₵99,999.99" },
  Ama: { due: /^Due in [12] days$|^Due tomorrow$/, level: "Distributor" },
  "Adwoa Serwaa": { due: /^Late 1[01] days$/, level: NORTH, more: "+1" },
  Esi: { due: /^Due in 1[45] days$/ },
  Kofi: { level: "Wholesale" },
  Yaw: {}
};
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.PRICE_SHOTS_DIR;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(`${SHOTS}/owed-tags-${name}.png`, Buffer.from(data, "base64"));
}

const CARDS = `(() => [...document.querySelectorAll("main [data-owed-person]")].map((card) => {
  const open = card.querySelector("[data-person-open], [data-owed-row]"), style = getComputedStyle(open), at = open.getBoundingClientRect();
  const inner = { left: at.left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth), right: at.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth) };
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }; };
  const name = card.querySelector("[data-party-name]"), amount = card.querySelector("[data-party-amount]");
  const tag = card.querySelector("[data-party-tag] > *"), level = card.querySelector("[data-price-level-tag]"), words = level?.querySelector("span"), more = level?.querySelector("[data-price-level-more]");
  return {
    name: name.textContent, inner, label: open.getAttribute("aria-label"), height: at.height,
    nameBox: box(name), oneLine: name.getBoundingClientRect().height <= parseFloat(getComputedStyle(name).lineHeight) + 1,
    amount: amount.textContent, amountBox: box(amount), line: !!card.querySelector("[data-party-line]"),
    due: tag && { ...box(tag), text: tag.textContent.trim(), cut: tag.scrollWidth > tag.clientWidth + 0.5 },
    level: level && { ...box(level), text: words.textContent, more: more?.textContent ?? "", moreBox: box(more), cut: words.scrollWidth > words.clientWidth + 0.5,
      pale: level.getAttribute("data-selected") === "false", fill: getComputedStyle(level).backgroundColor, colour: getComputedStyle(level).color }
  };
}))()`;

async function check(app, width) {
  const cards = await app.evaluate(CARDS);
  assert.equal(cards.length, 6, `${width}px: six cards`);
  assert.ok(await app.evaluate(`document.documentElement.scrollWidth <= innerWidth`), `${width}px: no sideways scroll`);
  for (const card of cards) {
    const at = `${width}px ${card.name.slice(0, 12)}`, expected = EXPECTED[card.name];
    assert.ok(card.oneLine, `${at}: the name is one line`);
    assert.ok(Math.abs(card.amountBox.right - card.inner.right) <= 1, `${at}: the amount at the right`);
    assert.ok(card.amountBox.top < card.nameBox.bottom && card.nameBox.right <= card.amountBox.left + 0.5, `${at}: the amount on the name's line, beside it`);
    if (expected.amount) assert.equal(card.amount, expected.amount, at);
    assert.equal(card.line, Boolean(expected.due || expected.level), `${at}: a second line only with a tag`);
    assert.ok(card.height >= 47.5, `${at}: ${card.height}px to tap`);
    assert.equal(Boolean(card.due), Boolean(expected.due), `${at}: the due tag`);
    if (card.due) {
      assert.match(card.due.text, expected.due, at);
      assert.ok(!card.due.cut && card.due.height <= 36 && card.due.top >= card.nameBox.bottom - 0.5, `${at}: the due tag whole, under the name ${JSON.stringify(card.due)}`);
      assert.ok(Math.abs(card.due.left - card.inner.left) <= 1, `${at}: the due tag at the left edge`);
    }
    assert.equal(Boolean(card.level), Boolean(expected.level), `${at}: the level tag`);
    if (card.level) {
      const { level } = card;
      assert.deepEqual([level.text, level.more, level.pale, level.fill, level.colour], [expected.level, expected.more ?? "", true, "rgb(226, 232, 240)", "rgb(15, 23, 42)"], at);
      assert.ok(Math.abs(level.left - (card.due ? card.due.right + 8 : card.inner.left)) <= 1, `${at}: right after the due tag, else at the left`);
      assert.ok(level.right <= card.inner.right + 0.5 && (!level.moreBox || level.moreBox.right <= level.right + 0.5), `${at}: inside the card`);
      if (card.due) assert.ok(Math.abs(level.height - card.due.height) <= 0.5 && Math.abs(level.top - card.due.top) <= 0.5, `${at}: as high as the due tag (${level.height}, ${card.due.height})`);
      assert.match(card.label, new RegExp(expected.level), `${at}: the name says the level`);
    }
  }
  // One edge; the selected row's 2px border (its own look) moves its content by 1px.
  const lefts = cards.filter((card) => card.due).map((card) => card.due.left);
  assert.ok(Math.max(...lefts) - Math.min(...lefts) <= 1.01, `${width}px: the due tags start at one edge (${lefts})`);
  assert.match(cards.find((card) => card.name === LONG).label, /, Wholesale, Distributor$/);
  if (width === 340) assert.ok(cards.find((card) => card.name === "Adwoa Serwaa").level.cut, "340px: the long level name is cut");
}

test("32 at 340, 360, 768 and 1280px: the due tag, then the pale level tag, on every card", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const [width, height] of [[340, 740], [360, 740], [768, 900], [1280, 900]]) {
      await app.open("owed", width, height);
      await app.tab("Owed");
      await waitFor(() => app.evaluate(`document.querySelectorAll("main [data-owed-person]").length === 5`), `${width}px: the list`);
      await app.evaluate(`document.querySelector("main [data-show-more]").click(), true`);
      await waitFor(() => app.evaluate(`document.querySelectorAll("main [data-owed-person]").length === 6`), `${width}px: all six`);
      await sleep(300);
      await check(app, width);
      if (width >= 768) {
        // The selected row's look is its own; its tag stays pale and readable on it.
        await app.evaluate(`[...document.querySelectorAll("main [data-owed-row]")].find((row) => row.textContent.includes("Adwoa")).click(), true`);
        await waitFor(() => app.evaluate(`document.querySelector('main [data-owed-row][aria-current="true"]')?.textContent.includes("Adwoa")`), `${width}px: selected`);
        await check(app, width);
      }
      await shot(app, `${width}`);
    }
  });
});
