import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// SLOW tier. The Sell customer tile, its sheet (phones 340, 360, 393) and its dialog (wide 768, 1024, 1280) in real
// Edge: sizes, long names cut with an ellipsis, nothing wider than the page, the bar where it was, X, Escape, the
// phone's Back, focus back on the tile and the keyboard path.
const LEVEL = "Distributors of the northern region"; // close to the 40 characters a name may have
const PERSON = "Kwabena Asamoah-Boateng Of Adum Market Road";
const seed = (levels) => `
  const shopId = await openFreshShop();
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  ${levels ? `await db.priceLevels.bulkAdd([level("base", null, 0, true), level("d", ${JSON.stringify(LEVEL)}, 1), level("w", "Wholesale", 2)]);` : ""}
  await createProduct({ name: "Milo 400g", price: "12", cost: "9" });
  await recordCreditSale({ amountPesewas: 500, name: ${JSON.stringify(PERSON)}${levels ? `, customerPriceLevelId: "d"` : ""} });
  await recordCreditSale({ amountPesewas: 300, name: "Kofi" });`;
const FORTY = "Kwabena Asamoah-Boateng Mensah-Owusu Adu"; // 40 characters
// The two owe the most a row is likely to show: GH₵99,999.99.
const big = `
  const shopId = await openFreshShop();
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await db.priceLevels.bulkAdd([level("base", null, 0, true), level("w", "Wholesale", 1)]);
  await createProduct({ name: "Milo 400g", price: "12", cost: "9" });
  await recordCreditSale({ amountPesewas: 9999999, name: ${JSON.stringify(FORTY)} });
  await recordCreditSale({ amountPesewas: 9999999, name: "Ama" });`;
// More people than the wide dialog's column has room for at 768x600.
const many = `${seed(true)}
  for (const name of ["Ama", "Baaba", "Coffie", "Dzifa"]) await recordCreditSale({ amountPesewas: 200, name });`;
const SEEDS = { levels: seed(true), one: seed(false), big, many };
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.PRICE_SHOTS_DIR;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, "base64"));
}

const q = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
const there = (app, selector, label) => waitFor(() => app.evaluate(`!!${q(selector)}`), label);
const gone = (app, selector, label) => waitFor(() => app.evaluate(`!${q(selector)}`), label);
async function tap(app, selector) {
  await waitFor(() => app.evaluate(`(() => { const el = ${q(selector)}; if (!el || el.disabled) return false; el.click(); return true; })()`), selector);
  await sleep(250);
}
async function key(app, name, code, text) {
  await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: name, code: name, windowsVirtualKeyCode: code, ...(text && { text }) });
  await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: name, code: name, windowsVirtualKeyCode: code });
  await sleep(200);
}
const tab = (app) => key(app, "Tab", 9);
const enter = (app) => key(app, "Enter", 13, "\r");
const escape = (app) => key(app, "Escape", 27);
// What has the focus: its accessible name, else its words.
const focused = (app) => app.evaluate(`(() => { const el = document.activeElement; return !el || el === document.body ? "body" : el.getAttribute("aria-label") || el.textContent.trim(); })()`);
const onTile = (app, label) => waitFor(() => app.evaluate(`document.activeElement?.hasAttribute("data-customer-tile") === true`), `${label}: the focus is back on the tile`);
const tileName = (app) => app.evaluate(`${q("[data-customer-tile]")}.getAttribute("aria-label")`);

// Every visible target and text of `scope`, and the page's width. The tag's text is 15px; all else 17px or more.
async function checkSizes(app, scope, width, label) {
  const found = await app.evaluate(`(() => {
    const scope = ${q(scope)};
    const shown = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden" && !el.closest(".sr-only");
    const small = [...(scope.matches("button") ? [scope] : scope.querySelectorAll("button"))].filter(shown)
      .filter((el) => el.getBoundingClientRect().height < 47.5).map((el) => (el.getAttribute("aria-label") || el.textContent) + " " + el.getBoundingClientRect().height);
    const texts = [];
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!node.textContent.trim() || !shown(el)) continue;
      texts.push({ text: node.textContent.trim().slice(0, 30), size: parseFloat(getComputedStyle(el).fontSize), tag: !!el.closest("[data-price-level-tag]") });
    }
    return { small, texts, scrollWidth: document.documentElement.scrollWidth };
  })()`);
  assert.deepEqual(found.small, [], `${label}: targets 48px or more`);
  assert.ok(found.scrollWidth <= width, `${label}: no sideways scroll (${found.scrollWidth})`);
  for (const { text, size, tag } of found.texts) assert.ok(tag ? size === 15 : size >= 17, `${label}: ${text} is ${size}px`);
}

const drawnTile = (app) => app.evaluate(`(() => {
  const tile = ${q("[data-customer-tile]")}, name = tile.querySelector("[data-tile-customer]"), tag = tile.querySelector("[data-price-level-tag]"), words = tag.querySelector("span");
  const r = tile.getBoundingClientRect(), t = tag.getBoundingClientRect(), style = getComputedStyle(tile);
  const cut = (el) => getComputedStyle(el).textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth;
  return { height: r.height, left: r.left, right: r.right, top: r.top, bottom: r.bottom, look: tile.dataset.levelLook, size: style.fontSize, background: style.backgroundColor,
    tagHeight: t.height, tagShare: t.width / r.width, tagInside: t.right <= r.right, tagBackground: getComputedStyle(tag).backgroundColor, icons: tile.querySelectorAll("svg").length,
    nameCut: cut(name), levelCut: cut(words), nameBeforeTag: name.getBoundingClientRect().right <= t.left + 0.5 };
})()`);

async function checkTile(app, width, label) {
  const tile = await drawnTile(app);
  assert.ok(Math.abs(tile.height - 48) < 0.5, `${label}: the tile is ${tile.height}px`);
  assert.ok(Math.abs(tile.tagHeight - 30) < 0.5, `${label}: the tag is ${tile.tagHeight}px`);
  assert.ok(tile.tagShare <= 0.451 && tile.tagInside && tile.nameBeforeTag, `${label}: the tag (${tile.tagShare})`);
  assert.equal(tile.icons, 2, `${label}: the person and the price tag icons`);
  assert.ok(tile.left >= 0 && tile.right <= width, `${label}: inside the page`);
  await checkSizes(app, "[data-customer-tile]", width, label);
  return tile;
}

// Where Sell's bottom bar stands, with one item in the sale.
const bar = (app) => app.evaluate(`(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), Math.round(r.left), Math.round(r.width)]; };
  const next = [...document.querySelectorAll("button")].find((b) => b.textContent.startsWith("Next · "));
  return { next: box(next), summary: box(${q("[data-sale-summary]")}), tabs: box(${q("[data-tab-bar]")}) };
})()`);

async function searchAndFind(app, scope, name) {
  await app.evaluate(`(${q(`${scope} input[aria-label="Search by name or phone"]`)}.focus(), true)`);
  await app.type(name);
  await sleep(250);
}

const ROWS = "[data-sale-level]";
const rowHeights = (app) => app.evaluate(`[...document.querySelectorAll("${ROWS}")].map((el) => el.getBoundingClientRect().height)`);

test("phones 340, 360 and 393: the tile, long names cut, the sheet, its closing and the bar where it was", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const width of [340, 360, 393]) {
      const height = 700;
      await app.open("one", width, height);
      await tap(app, "[data-item-tile]");
      await there(app, "[data-sale-summary]", `${width}: the summary`);
      assert.equal(await app.evaluate(`!!${q("[data-customer-tile]")}`), false, `${width}: one level, no tile`);
      const before = await bar(app);

      await app.open("levels", width, height);
      await there(app, "[data-customer-tile]", `${width}: the tile`);
      const plain = await checkTile(app, width, `${width}: plain`);
      assert.equal(plain.look, "base");
      assert.equal(await tileName(app), "Customer, Selling at Retail");
      const around = await app.evaluate(`(() => ({ over: ${q('[role="radio"][aria-label="Sell by amount"]')}.getBoundingClientRect().bottom, under: ${q("[data-item-tile]")}.getBoundingClientRect().top,
        switch: ${q('[role="radiogroup"]')}.getBoundingClientRect().width }))()`);
      assert.ok(plain.top >= around.over && plain.bottom <= around.under, `${width}: under the switch, above the items`);
      assert.ok(plain.right - plain.left >= around.switch - 0.5, `${width}: full width`);
      await tap(app, "[data-item-tile]");
      await there(app, "[data-sale-summary]", `${width}: the summary`);
      assert.deepEqual(await bar(app), before, `${width}: Next, the summary button and the tab bar are where they were`);
      await shot(app, `${width}-tile`);

      // The sheet: the X, then Escape, then the phone's Back. Each gives the focus back to the tile.
      await tap(app, "[data-customer-tile]");
      await there(app, "[data-customer-sheet] [data-person-name]", `${width}: the sheet and its people`);
      const rows = await rowHeights(app);
      assert.ok(rows.length === 3 && rows.every((row) => row >= 55.5), `${width}: the level rows are ${rows}`);
      await checkSizes(app, "[data-customer-sheet]", width, `${width}: the sheet`);
      await shot(app, `${width}-sheet`);
      await tap(app, '[data-customer-sheet] [aria-label="Close"]');
      await gone(app, "[data-customer-sheet]", `${width}: X closes`);
      await onTile(app, `${width}: X`);

      await tap(app, "[data-customer-tile]");
      await there(app, "[data-customer-sheet]", `${width}: again`);
      await escape(app);
      await gone(app, "[data-customer-sheet]", `${width}: Escape closes`);
      await onTile(app, `${width}: Escape`);

      await tap(app, "[data-customer-tile]");
      await there(app, "[data-customer-sheet]", `${width}: once more`);
      await app.evaluate("(history.back(), true)");
      await gone(app, "[data-customer-sheet]", `${width}: Back closes`);
      await onTile(app, `${width}: Back`);
      assert.equal(await app.evaluate(`!!${q("[data-sale-summary]")}`), true, `${width}: still on Sell, the sale kept`);

      // A level by hand keeps the sheet open; a customer closes it.
      await tap(app, "[data-customer-tile]");
      await tap(app, '[data-sale-level="d"]');
      assert.equal(await app.evaluate(`!!${q("[data-customer-sheet]")}`), true);
      await tap(app, '[data-customer-sheet] [aria-label="Close"]');
      const other = await checkTile(app, width, `${width}: another level`);
      assert.equal(other.look, "other");
      assert.equal(other.levelCut, true, `${width}: the long level name is cut`);
      assert.notEqual(other.tagBackground, plain.tagBackground, `${width}: the dark tag`);
      assert.notEqual(other.background, plain.background, `${width}: the selected look`);

      await tap(app, "[data-customer-tile]");
      await there(app, "[data-customer-sheet] [data-person-name]", `${width}: the people`);
      await searchAndFind(app, "[data-customer-sheet]", "Kwabena");
      await app.click("Kwabena Asamoah");
      await gone(app, "[data-customer-sheet]", `${width}: a customer closes it`);
      const named = await checkTile(app, width, `${width}: a long name`);
      assert.equal(named.nameCut, true, `${width}: the long name is cut`);
      assert.equal(await tileName(app), `Customer ${PERSON}, Selling at ${LEVEL}`);
      assert.equal(await app.evaluate(`${q("[data-sale-said]")}.textContent`), `Selling at ${LEVEL} prices for ${PERSON}.`);
      await shot(app, `${width}-named`);

      await tap(app, "[data-customer-tile]");
      await there(app, "[data-remove-customer]", `${width}: Remove`);
      await checkSizes(app, "[data-customer-sheet]", width, `${width}: the sheet with a customer`);
      await tap(app, "[data-remove-customer]");
      await tap(app, '[data-customer-sheet] [aria-label="Close"]');
      assert.equal(await tileName(app), `Customer, Selling at ${LEVEL}`, `${width}: the level stays`);
    }
  });
});

// A person's row in the picker: the amount as wide as its text, and the name with all the room left of it.
async function checkRow(app, name, width, label) {
  const row = await app.evaluate(`(() => {
    const el = [...document.querySelectorAll("[data-person-name]")].find((n) => n.textContent === ${JSON.stringify(name)});
    const amount = el.nextElementSibling, button = el.closest("button");
    const n = el.getBoundingClientRect(), a = amount.getBoundingClientRect(), b = button.getBoundingClientRect();
    const range = document.createRange(); range.selectNodeContents(amount);
    return { text: amount.textContent, size: parseFloat(getComputedStyle(amount).fontSize), lines: range.getClientRects().length,
      clipped: amount.scrollWidth > amount.clientWidth, spare: a.width - range.getBoundingClientRect().width, gap: a.left - n.right,
      end: b.right - parseFloat(getComputedStyle(button).paddingRight) - parseFloat(getComputedStyle(button).borderRightWidth) - a.right,
      inside: b.right <= document.documentElement.clientWidth, cut: el.scrollWidth > el.clientWidth, scrollWidth: document.documentElement.scrollWidth };
  })()`);
  const told = `${label}: ${name}: ${JSON.stringify(row)}`;
  assert.match(row.text, /₵99,999\.99$/, told);
  assert.ok(row.size >= 17 && row.lines === 1 && !row.clipped && Math.abs(row.spare) <= 1, told);
  assert.ok(Math.abs(row.gap - 12) <= 1 && Math.abs(row.end) <= 1 && row.inside, told);
  assert.equal(row.cut, name === FORTY, told);
  assert.ok(row.scrollWidth <= width, told);
}

test("phones 340, 360 and 393: a 40-character name and a large amount, on the sheet and on 17", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const width of [340, 360, 393]) {
      await app.open("big", width, 700);
      await tap(app, "[data-item-tile]");
      await tap(app, "[data-customer-tile]");
      await there(app, "[data-customer-sheet] [data-person-name]", `${width}: the sheet and its people`);
      for (const name of [FORTY, "Ama"]) await checkRow(app, name, width, `${width}: the sheet`);
      await shot(app, `${width}-big-sheet`);
      await tap(app, '[data-customer-sheet] [aria-label="Close"]');

      await app.click("^Next · ");
      await app.click("^Owe$");
      await app.click("^Next$");
      await there(app, "[data-person-name]", `${width}: 17`);
      for (const name of [FORTY, "Ama"]) await checkRow(app, name, width, `${width}: 17`);
      await shot(app, `${width}-big-owe`);
    }
  });
});

// PL-7 F3: the wide dialog's two columns. customer: whether one is chosen, so Remove is there.
async function checkColumns(app, width, customer, label) {
  const found = await app.evaluate(`(() => {
    const box = (s) => ${q("[data-wide-dialog]")}.querySelector(s)?.getBoundingClientRect() ?? null;
    const dialog = ${q("[data-wide-dialog]")}, levels = box("[data-customer-levels-column]"), people = box("[data-customer-people-column]");
    const search = box("[data-customer-people-column] label"), remove = box("[data-remove-customer]"), list = dialog.querySelector("[data-people-scroll]");
    const add = [...dialog.querySelectorAll("button")].find((b) => b.textContent.includes("New person")).getBoundingClientRect();
    const rows = [...dialog.querySelectorAll("[data-sale-level]")].map((el) => el.getBoundingClientRect());
    return { whole: dialog.scrollHeight <= dialog.clientHeight && dialog.scrollWidth <= dialog.clientWidth, height: dialog.getBoundingClientRect().height,
      levels: levels && { left: levels.left, right: levels.right, width: levels.width, rows: rows.map((r) => r.height), stacked: rows.every((r, i) => !i || r.top >= rows[i - 1].bottom) },
      people: { left: people.left, width: people.width, bottom: people.bottom }, search: { bottom: search.bottom, right: search.right },
      remove: remove && { top: remove.top, bottom: remove.bottom, right: remove.right, width: remove.width, border: getComputedStyle(dialog.querySelector("[data-remove-customer]")).borderTopWidth },
      list: { top: list.getBoundingClientRect().top, bottom: list.getBoundingClientRect().bottom, height: list.clientHeight, scrolls: list.scrollHeight > list.clientHeight },
      add: { top: add.top, bottom: add.bottom, width: add.width, height: add.height } };
  })()`);
  const told = `${label}: ${JSON.stringify(found)}`;
  assert.ok(found.whole, told);
  assert.ok(found.levels.right <= found.people.left && found.levels.stacked, told);
  const share = found.levels.width / (found.levels.width + found.people.width);
  assert.ok(share > 0.37 && share < 0.43, `${told} ${share}`);
  assert.ok(found.levels.rows.every((row) => row >= 47.5 && row <= 56.5), told);
  assert.ok(found.list.top >= found.search.bottom && found.list.bottom <= found.add.top && found.list.height >= 120, told);
  assert.ok(Math.abs(found.people.bottom - 4 - found.add.bottom) < 2 && found.add.width >= 159.5 && found.add.width <= 240.5 && found.add.height >= 47.5, told);
  assert.equal(Boolean(found.remove), customer, told);
  if (customer) {
    assert.ok(found.remove.width >= 159.5 && found.remove.width <= 240.5 && found.remove.border === "2px", told);
    assert.ok(found.remove.top >= found.search.bottom && found.remove.bottom <= found.list.top && Math.abs(found.remove.right - found.search.right) < 2, told);
  }
  return found;
}

test("wide 768x600, 1024 and 1280: two columns, the people scroll inside theirs and the dialog does not", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const [width, height] of [[768, 600], [1024, 700], [1280, 800]]) {
      const label = `${width}x${height}`;
      await app.open("many", width, height);
      await tap(app, "[data-customer-tile]");
      await there(app, "[data-wide-dialog] [data-person-name]", `${label}: the dialog`);
      const before = await checkColumns(app, width, false, label);
      if (height === 600) assert.ok(before.list.scrolls, `${label}: the people scroll in their column`);
      await checkSizes(app, "[data-wide-dialog]", width, label);
      await shot(app, `${width}-columns`);
      // A search narrows the people and the dialog keeps its height.
      await searchAndFind(app, "[data-wide-dialog]", "Kofi");
      assert.equal(await app.evaluate(`${q("[data-wide-dialog]")}.getBoundingClientRect().height`), before.height, `${label}: the same height while searching`);
      await app.click("Kofi");
      await gone(app, "[data-wide-dialog]", `${label}: a customer closes it`);

      await tap(app, "[data-customer-tile]");
      await there(app, "[data-wide-dialog] [data-remove-customer]", `${label}: Remove`);
      await checkColumns(app, width, true, `${label}: with a customer`);
      await checkSizes(app, "[data-wide-dialog]", width, `${label}: with a customer`);
      await shot(app, `${width}-columns-customer`);
      // Levels, search, Edit contact, Remove, the people, New person, then the X.
      assert.equal(await focused(app), "Retail", `${label}: focus starts on the levels`);
      for (const next of [LEVEL, "Wholesale", "Search by name or phone", "Edit contact", "Remove Kofi"]) {
        await tab(app);
        assert.equal(await focused(app), next, `${label}: the Tab order`);
      }
      await escape(app);
      await gone(app, "[data-wide-dialog]", `${label}: Escape closes`);
      await onTile(app, `${label}: Escape`);
    }
  });
});

test("wide 768, 1024 and 1280: the tile first in This sale, the dialog and the keyboard path", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const width of [768, 1024, 1280]) {
      await app.open("levels", width, 800);
      await there(app, "[data-customer-tile]", `${width}: the tile`);
      await checkTile(app, width, `${width}: plain`);
      const place = await app.evaluate(`(() => { const pane = ${q('section[aria-labelledby="this-sale"]')};
        return { first: pane.firstElementChild.hasAttribute("data-customer-tile"), grid: ${q("[data-item-tile]")}.getBoundingClientRect().right <= pane.getBoundingClientRect().left }; })()`);
      assert.deepEqual(place, { first: true, grid: true }, `${width}: first in the right-hand pane, the items on the left`);

      // Enter opens it; Tab goes through the levels, the search, the customers and New person.
      await app.evaluate(`(${q("[data-customer-tile]")}.focus(), true)`);
      await enter(app);
      await there(app, "[data-wide-dialog] [data-person-name]", `${width}: the dialog and its people`);
      assert.equal(await focused(app), "Retail", `${width}: focus starts on the levels`);
      for (const next of [LEVEL, "Wholesale", "Search by name or phone"]) {
        await tab(app);
        assert.equal(await focused(app), next, `${width}: the Tab order`);
      }
      await tab(app);
      assert.match(await focused(app), /Kwabena/, `${width}: then the customers`);
      await tab(app);
      assert.match(await focused(app), /Kofi/);
      await tab(app);
      assert.match(await focused(app), /New person/, `${width}: then New person`);
      await tab(app);
      assert.equal(await focused(app), "Close", `${width}: focus stays inside`);
      const rows = await rowHeights(app);
      assert.ok(rows.every((row) => row >= 55.5), `${width}: the level rows are ${rows}`);
      await checkSizes(app, "[data-wide-dialog]", width, `${width}: the dialog`);
      await shot(app, `${width}-dialog`);
      await escape(app);
      await gone(app, "[data-wide-dialog]", `${width}: Escape closes`);
      await onTile(app, `${width}: Escape`);

      await tap(app, "[data-customer-tile]");
      await tap(app, '[data-wide-dialog] [aria-label="Close"]');
      await gone(app, "[data-wide-dialog]", `${width}: X closes`);
      await onTile(app, `${width}: X`);

      // Enter on a customer chooses them and closes the dialog.
      await enter(app);
      await there(app, "[data-wide-dialog] [data-person-name]", `${width}: again`);
      for (let step = 0; step < 4; step += 1) await tab(app);
      assert.match(await focused(app), /Kwabena/);
      await enter(app);
      await gone(app, "[data-wide-dialog]", `${width}: Enter on a customer closes it`);
      await onTile(app, `${width}: a customer`);
      assert.equal(await tileName(app), `Customer ${PERSON}, Selling at ${LEVEL}`);
      const named = await checkTile(app, width, `${width}: a long name`);
      assert.equal(named.look, "other");
      assert.equal(named.levelCut, true, `${width}: the long level name is cut`);
      await shot(app, `${width}-named`);
    }
  });
});
