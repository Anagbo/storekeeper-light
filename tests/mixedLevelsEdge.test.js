import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// SLOW tier. A line's price level on the cart in real Edge (design section 13, point 8): the tag under the name, the
// levels unfolded inside the line, with 2 and 5 levels, three lines and 40-character names, on the phone (340, and 700
// where a line is one row), and on wide (768, 1024, 1280). Less, More and the bin stay where they are without levels.
const ITEM = "Cowbell Chocolate Drink Powder Big Tin A"; // 40 characters
const LONG = "Distributors of the northern region area"; // 40 characters
const seed = ({ levels, role, allowed }) => `
  const shopId = await openFreshShop();
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  const all = [level("base", null, 0, true), level("w", "Wholesale", 1), level("d", ${JSON.stringify(LONG)}, 2), level("t", "Trade", 3), level("s", "Staff", 4)];
  await db.priceLevels.bulkAdd(all.slice(0, ${levels}));
  const milo = await createProduct({ name: ${JSON.stringify(ITEM)}, price: "12", cost: "9" });
  await createProduct({ name: "Sugar 1kg", price: "9", cost: "5" });
  await createProduct({ name: "Rice", price: "6", cost: "4" });
  await db.itemPrices.add({ id: "p-w", productId: milo.id, priceLevelId: "w", pricePesewas: 1000, createdAt: 1, updatedAt: 1, deletedAt: null, shopId });
  await recordCreditSale({ amountPesewas: 500, name: "Ama", customerPriceLevelId: "w"${allowed ? `, customerAllowedPriceLevelIds: ${JSON.stringify(allowed)}` : ""} });
  await recordCreditSale({ amountPesewas: 300, name: "Kofi" });
  ${role ? `await becomeRole(shopId, ${JSON.stringify(role)});` : ""}`;
const SEEDS = { one: seed({ levels: 1 }), two: seed({ levels: 2 }), three: seed({ levels: 3 }), four: seed({ levels: 4 }), five: seed({ levels: 5 }),
  seller: seed({ levels: 2, role: "salesperson" }), sellerThree: seed({ levels: 3, role: "salesperson", allowed: ["w", "d"] }),
  // The owner's phone check: Ben may buy at Wholesale only.
  ben: `${seed({ levels: 1 })}
  await db.priceLevels.bulkAdd([level("w", "Wholesale", 1), level("d", "Distributor", 2), level("b", "Bulk", 3)]);
  await recordCreditSale({ amountPesewas: 200, name: "Ben", customerPriceLevelId: "w" });` };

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
const escape = (app) => key(app, "Escape", 27);
const enter = (app) => key(app, "Enter", 13, "\r");
const tab = (app) => key(app, "Tab", 9);

// Three lines on Sell, and on the phone the sale sheet open over them.
async function open(app, name, width, height) {
  await app.open(name, width, height);
  for (const item of [ITEM, "Sugar 1kg", "Rice"]) await tap(app, `[data-item-tile="${item}"]`);
  if (width < 768) await tap(app, "[data-sale-summary]");
  await waitFor(() => app.evaluate(`document.querySelectorAll("[data-cart-line]").length === 3`), `${name} ${width}: three lines`);
  await sleep(300);
}

// Each cart line: its tag, its controls and its unfolded levels, as drawn.
const lines = (app) => app.evaluate(`(() => [...document.querySelectorAll("[data-cart-line]")].map((line) => {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const button = (word) => line.querySelector('button[aria-label^="' + word + ' "]');
  const tag = line.querySelector("[data-line-tag]"), pill = tag?.querySelector("[data-price-level-tag]") ?? tag?.firstElementChild;
  const style = pill && getComputedStyle(pill);
  return {
    line: box(line), tag: box(tag), pill: box(pill), less: box(button("Less")), more: box(button("More")), bin: box(button("Remove")), levels: box(line.querySelector("[data-line-levels]")),
    name: tag?.getAttribute("aria-label") ?? "", expanded: tag?.getAttribute("aria-expanded") ?? null, button: tag?.tagName === "BUTTON",
    size: style ? parseFloat(style.fontSize) : null, fill: style?.backgroundColor ?? null, border: style ? style.borderTopWidth : null,
    choices: [...line.querySelectorAll("[data-line-level]")].map((b) => ({ words: b.textContent, height: b.getBoundingClientRect().height, width: b.getBoundingClientRect().width, on: b.getAttribute("aria-checked") === "true", tick: !!b.querySelector("[data-line-level-tick]"), whole: b.scrollWidth <= b.clientWidth }))
  };
}))()`);
const overlaps = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
// Where the controls stand, counted from the line's own edges.
const places = (drawn) => drawn.map(({ line, less, more, bin }) => [less.left - line.left, more.left - line.left, line.right - bin.right, bin.width, more.top - less.top, bin.top - less.top].map(Math.round));

async function noSideways(app, width, label) {
  const found = await app.evaluate(`({ scroll: document.documentElement.scrollWidth,
    outside: [...document.querySelectorAll("[data-cart-line] *")].filter((el) => el.getClientRects().length && !el.closest(".sr-only")).filter((el) => { const r = el.getBoundingClientRect(); return r.left < -0.5 || r.right > innerWidth + 0.5; }).map((el) => el.tagName + " " + el.textContent.slice(0, 20)) })`);
  assert.ok(found.scroll <= width, `${label}: no sideways scroll (${found.scroll})`);
  assert.deepEqual(found.outside, [], `${label}: nothing outside the page`);
}
// Sell's bottom bar and the summary button.
const bar = (app) => app.evaluate(`(() => [...document.querySelectorAll("[data-sale-summary], [data-tab-bar]")].concat([...document.querySelectorAll("button")].filter((b) => b.textContent.startsWith("Next · ")))
  .map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), Math.round(r.left), Math.round(r.width)]; }))()`);
const focusedTag = (app) => app.evaluate(`document.activeElement?.getAttribute("data-line-tag") ? document.activeElement.getAttribute("aria-label") : "not a tag"`);
const said = (app) => app.evaluate(`${q("[data-line-level-said]")}?.textContent ?? ""`);
async function unfold(app, index) {
  await waitFor(() => app.evaluate(`(() => { const el = document.querySelectorAll("[data-cart-line]")[${index}]?.querySelector("button[data-line-tag]"); if (!el || el.disabled) return false; el.focus(); el.click(); return true; })()`), `line ${index}: its tag`);
  await there(app, "[data-line-levels]", `line ${index}: unfolds`);
  await sleep(300);
}
async function pickLevel(app, id) {
  await tap(app, `[data-line-level="${id}"]`);
  await gone(app, "[data-line-levels]", `${id}: the line folds`);
}

async function checkLines(app, width, count, label) {
  const plain = await lines(app);
  for (const line of plain) {
    assert.ok(line.button, `${label}: every line has a tag button`);
    assert.ok(Math.abs(line.pill.height - 30) < 0.5 && line.tag.height >= 47.5 && line.size === 15, `${label}: 30px to look at, 48px to tap, 15px text ${JSON.stringify([line.pill.height, line.tag.height, line.size])}`);
    assert.equal(line.expanded, "false", label);
    assert.ok(line.pill.right <= line.line.right + 0.5, `${label}: the tag stays in its line`);
    for (const control of [line.less, line.more, line.bin]) assert.ok(!overlaps(line.tag, control), `${label}: the tag's tap area covers no control ${JSON.stringify([line.tag, control])}`);
  }
  assert.match(plain[0].name, new RegExp(`^${ITEM}, Price level, Retail$`), label);
  await noSideways(app, width, label);
  return plain;
}

// The levels of one line, unfolded.
async function checkUnfolded(app, width, count, index, label) {
  const drawn = await lines(app);
  const line = drawn[index];
  assert.deepEqual(drawn.map((entry) => entry.levels !== null), drawn.map((_, at) => at === index), `${label}: one line unfolded`);
  assert.equal(line.expanded, "true", label);
  assert.equal(line.choices.length, count, label);
  for (const choice of line.choices) assert.ok(choice.height >= 47.5 && choice.whole, `${label}: ${JSON.stringify(choice)}`);
  assert.deepEqual(line.choices.map((choice) => [choice.on, choice.tick]), line.choices.map((_, at) => [at === 0, at === 0]), `${label}: the present level ticked`);
  assert.ok(Math.abs(line.levels.left - line.line.left) < 1 && Math.abs(line.levels.right - line.line.right) < 1, `${label}: full width of the line`);
  assert.ok(line.levels.top >= line.pill.bottom - 0.5, `${label}: under the tag`);
  if (width < 640) assert.ok(line.levels.bottom <= line.less.top + 0.5, `${label}: between the tag and the controls`);
  else assert.ok(line.levels.top >= line.less.bottom - 0.5, `${label}: under the row`);
  for (const control of [line.less, line.more, line.bin]) assert.ok(!overlaps(line.tag, control), `${label}: the tag covers no control`);
  await noSideways(app, width, label);
}

for (const [width, height] of [[340, 667], [700, 800], [768, 900], [1024, 800], [1280, 800]]) {
  test(`${width}: a line's level on the line, with 2 and 5 levels`, { skip, timeout: 420_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS }, async (app) => {
      await open(app, "one", width, height);
      const without = places(await lines(app));
      assert.equal(await app.evaluate(`document.querySelectorAll("[data-line-tag]").length`), 0, `${width}: a one-level shop has no tag`);

      for (const [name, count] of [["two", 2], ["five", 5]]) {
        const label = `${width}, ${count} levels`;
        await open(app, name, width, height);
        const before = await bar(app);
        const plain = await checkLines(app, width, count, label);
        assert.deepEqual(places(plain), without, `${label}: Less, More and the bin where they were`);
        await shot(app, `${width}-${count}-folded`);

        await unfold(app, 0);
        await checkUnfolded(app, width, count, 0, label);
        assert.deepEqual(await bar(app), before, `${label}: the bar does not move`);
        if (width < 768) {
          const sheet = await app.evaluate(`(() => { const box = ${q("[data-sale-sheet]")}.getBoundingClientRect(), area = ${q("[data-sale-sheet-lines]")}.getBoundingClientRect(), line = ${q("[data-line-levels]")}.closest("[data-cart-line]").getBoundingClientRect();
            return { height: box.height, limit: innerHeight * 0.7, inView: line.top >= area.top - 1 && (line.bottom <= area.bottom + 1 || line.height > area.height) }; })()`);
          assert.ok(sheet.height <= sheet.limit + 1 && sheet.inView, `${label}: ${JSON.stringify(sheet)}`);
        }
        await shot(app, `${width}-${count}-unfolded`);

        // One at a time, and the last line scrolls into view.
        await unfold(app, 2);
        await checkUnfolded(app, width, count, 2, `${label}, the last line`);

        // Escape folds it and goes no further; the focus is on its tag.
        await escape(app);
        await gone(app, "[data-line-levels]", `${label}: Escape folds`);
        assert.equal(await focusedTag(app), "Rice, Price level, Retail", `${label}: focus on the tag`);
        assert.equal(await app.evaluate(`document.querySelectorAll("[data-cart-line]").length`), 3, `${label}: the sale stays on show`);

        // A choice applies at once: folded, the amount changed, said, focus on the tag, the tag filled.
        await unfold(app, 0);
        await pickLevel(app, "w");
        assert.equal(await said(app), "Selling at Wholesale", label);
        assert.equal(await focusedTag(app), `${ITEM}, Price level, Wholesale`, label);
        await waitFor(() => app.evaluate(`/₵10\\.00/.test(document.querySelector("[data-cart-line]").textContent)`), `${label}: the new amount`);
        const chosen = await lines(app);
        assert.notEqual(chosen[0].fill, chosen[1].fill, `${label}: an own level is filled, a following one outlined`);
        assert.deepEqual([chosen[0].border, chosen[1].border], ["0px", "1px"], label);

        if (count === 5) {
          await unfold(app, 1);
          await pickLevel(app, "d");
          const long = (await lines(app))[1];
          assert.ok(long.pill.right <= long.line.right + 0.5 && Math.abs(long.pill.height - 30) < 0.5, `${label}: a 40-character level name is cut in the tag`);
          await noSideways(app, width, `${label}, the long level`);
          await shot(app, `${width}-${count}-long-level`);
        }

        if (width < 768) {
          // The phone's Back closes the sale sheet, as before: folding left no history entry.
          await unfold(app, 0);
          await app.evaluate("history.back(), true");
          await gone(app, "[data-sale-sheet]", `${label}: one Back closes the sheet`);
        } else {
          // Keyboard: Enter on the tag unfolds, Tab goes to the levels, Enter chooses; the focus comes back.
          await app.evaluate(`(document.querySelectorAll("[data-cart-line]")[2].querySelector("button[data-line-tag]").focus(), true)`);
          await enter(app);
          await there(app, "[data-line-levels]", `${label}: Enter unfolds`);
          await app.evaluate(`(document.querySelector('[data-line-level="base"]').focus(), true)`);
          await tab(app);
          await enter(app);
          await gone(app, "[data-line-levels]", `${label}: Enter chooses`);
          assert.equal(await focusedTag(app), "Rice, Price level, Wholesale", label);
          assert.equal(await app.evaluate(`!!${q("[data-wide-dialog]")}`), false, `${label}: no dialog`);
        }
      }
    });
  });
}

// The choices of one group as drawn, in the order of the document (the keyboard's and a screen reader's).
const group = (app, selector) => app.evaluate(`(() => { const buttons = [...document.querySelectorAll(${JSON.stringify(selector)})], box = buttons[0].parentElement, whole = box.getBoundingClientRect();
  return { width: whole.width, names: buttons.map((b) => b.textContent), ticked: buttons.map((b) => b.getAttribute("aria-checked") === "true" || b.getAttribute("aria-pressed") === "true"),
    choices: buttons.map((b) => { const r = b.getBoundingClientRect(); return { left: r.left - whole.left, top: r.top - whole.top, width: r.width, height: r.height, whole: b.scrollWidth <= b.clientWidth }; }) }; })()`);

// Retail first; an odd count: Retail alone on a full first row, the rest in pairs; an even count: pairs. Never one choice
// alone in half a row. One column: every choice full width.
function checkRows({ width, names, ticked, choices }, count, columns, label) {
  const told = `${label}: ${JSON.stringify(choices)}`;
  assert.equal(choices.length, count, told);
  assert.match(names[0], /^Retail/, `${label}: the base first`);
  assert.equal(ticked.filter(Boolean).length, 1, `${label}: exactly one ticked`);
  const half = (width - 8) / 2;
  const full = (index) => columns === 1 || (count % 2 === 1 && index === 0);
  choices.forEach((choice, index) => {
    assert.ok(choice.whole && choice.height >= 47.5 && Math.abs(choice.height - choices[0].height) < 0.6, `${told}: one height`);
    assert.ok(Math.abs(choice.width - (full(index) ? width : half)) < 1, `${told}: choice ${index} is ${full(index) ? "full" : "half"} width`);
    if (index) assert.ok(choice.top > choices[index - 1].top + 1 || choice.left > choices[index - 1].left + 1, `${told}: reading order is the document's`);
  });
  // Every row holds one full choice or two halves.
  const rows = Map.groupBy(choices, (choice) => Math.round(choice.top));
  for (const row of rows.values()) assert.ok(row.length === columns || (row.length === 1 && Math.abs(row[0].width - width) < 1), `${told}: no choice alone in half a row`);
}

const enlarged = async (app, on) => { await app.evaluate(`(document.documentElement.style.fontSize = ${JSON.stringify(on ? "20.8px" : "")}, true)`); await sleep(250); };

// The line's choices and, on the phone, the Customer sheet's: their rows, enlarged text, and a tap on the ticked one.
async function checkChoiceRows(app, width, count, label) {
  await unfold(app, 0);
  const line = "[data-line-level]";
  checkRows(await group(app, line), count, 2, `${label}, the line`);
  await shot(app, `${width}-${label.replaceAll(" ", "-")}-line`);
  await enlarged(app, true);
  checkRows(await group(app, line), count, 1, `${label}, the line, text 1.3`);
  await enlarged(app, false);
  const amount = `document.querySelector("[data-cart-line]").textContent`;
  const before = await app.evaluate(amount);
  await tap(app, '[data-line-level][aria-checked="true"]');
  assert.equal(await app.evaluate(amount), before, `${label}: the ticked choice changes nothing`);
  assert.equal(await said(app), "", label);
  checkRows(await group(app, line), count, 2, `${label}, after the ticked one`);
  if (width >= 768) return;

  await app.evaluate("history.back(), true");
  await gone(app, "[data-sale-sheet]", `${label}: the sale sheet closes`);
  await tap(app, "[data-customer-tile]");
  await there(app, "[data-sale-level]", `${label}: the Customer sheet's levels`);
  const sheet = "[data-sale-level]";
  checkRows(await group(app, sheet), count, 2, `${label}, the sheet`);
  await shot(app, `${width}-${label.replaceAll(" ", "-")}-sheet`);
  await enlarged(app, true);
  checkRows(await group(app, sheet), count, 1, `${label}, the sheet, text 1.3`);
  await enlarged(app, false);
  await tap(app, '[data-sale-level][aria-pressed="true"]');
  assert.equal(await app.evaluate(`${q("[data-level-said]")}.textContent`), "", `${label}: the ticked level says nothing`);
  assert.equal(await app.evaluate(`!!${q("[data-customer-sheet]")}`), true, `${label}: the sheet stays`);
}

for (const width of [340, 1280]) {
  test(`${width}: 2 to 5 choices and a salesperson's 2 and 3: never one choice alone in half a row`, { skip, timeout: 420_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS }, async (app) => {
      for (const [name, count] of [["two", 2], ["three", 3], ["four", 4], ["five", 5]]) {
        await open(app, name, width, 800);
        await checkChoiceRows(app, width, count, `${count} choices`);
      }
      for (const [name, count] of [["seller", 2], ["sellerThree", 3]]) {
        await open(app, name, width, 800);
        if (width < 768) { await app.evaluate("history.back(), true"); await gone(app, "[data-sale-sheet]", "closed"); }
        await tap(app, "[data-customer-tile]");
        await waitFor(() => app.evaluate(`(() => { const el = [...document.querySelectorAll("[data-person-name]")].find((n) => n.textContent === "Ama"); if (!el) return false; el.closest("button").click(); return true; })()`), "Ama");
        await sleep(300);
        if (width < 768) await tap(app, "[data-sale-summary]");
        await there(app, "[data-line-tag]", `${name}: the tags`);
        await checkChoiceRows(app, width, count, `salesperson ${count}`);
      }
    });
  });
}

// The question as drawn: its words, and whether each button is in view and on top of everything.
const asked = (app) => app.evaluate(`(() => { const dialog = document.querySelector('[role="alertdialog"]'); if (!dialog) return null;
  return { words: dialog.querySelector("h2").textContent, buttons: [...dialog.querySelectorAll("button")].map((b) => { const r = b.getBoundingClientRect();
    return { words: b.textContent, shown: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && r.height >= 47.5 && b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) }; }) }; })()`);
async function answerWith(app, words) {
  await waitFor(() => app.evaluate(`(() => { const el = [...document.querySelectorAll('[role="alertdialog"] button')].find((b) => b.textContent === ${JSON.stringify(words)}); if (!el) return false; el.click(); return true; })()`), words);
  await gone(app, '[role="alertdialog"]', `${words}: the question goes`);
  await sleep(300);
}
async function checkAsked(app, keep, label) {
  await there(app, '[role="alertdialog"]', `${label}: asked`);
  await sleep(300);
  assert.deepEqual(await asked(app), { words: "Use Ben’s Wholesale prices?", buttons: [{ words: "Use Wholesale prices", shown: true }, { words: `Keep ${keep} prices`, shown: true }] }, label);
  assert.ok(await app.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${label}: no sideways scroll`);
}
const tileName = (app) => app.evaluate(`${q("[data-customer-tile]")}.getAttribute("aria-label")`);

for (const width of [340, 1280]) {
  test(`${width}: a level tapped after Ben is asked about, in the sheet and on a line`, { skip, timeout: 420_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS }, async (app) => {
      await open(app, "ben", width, 800);
      if (width < 768) {
        await app.evaluate("history.back(), true");
        await gone(app, "[data-sale-sheet]", "closed");
      }
      const sheetTap = async (id) => {
        await tap(app, "[data-customer-tile]");
        await tap(app, `[data-sale-level="${id}"]`);
      };
      // (a) Distributor by hand, then Ben.
      await sheetTap("d");
      assert.equal(await asked(app), null, "no customer: no question");
      await tap(app, "[data-sale-level=\"d\"]");
      await app.evaluate("history.back(), true");
      await gone(app, "[data-customer-sheet]", "closed");
      await tap(app, "[data-customer-tile]");
      await waitFor(() => app.evaluate(`(() => { const el = [...document.querySelectorAll("[data-person-name]")].find((n) => n.textContent === "Ben"); if (!el) return false; el.closest("button").click(); return true; })()`), "Ben");
      await checkAsked(app, "Distributor", `${width} a`);
      await answerWith(app, "Use Wholesale prices");

      // (b) Ben is the customer, then Distributor: Escape leaves the sale as it was.
      await sheetTap("d");
      await checkAsked(app, "Distributor", `${width} b`);
      await shot(app, `${width}-ben-asked-sheet`);
      assert.equal(await app.evaluate(`!!${q("[data-customer-sheet]")}`), false, "the sheet closed");
      await escape(app);
      await gone(app, '[role="alertdialog"]', "Escape");
      assert.equal(await tileName(app), "Customer Ben, Selling at Wholesale");

      // (c) then Bulk: the phone's Back the same, and Keep takes it.
      await sheetTap("b");
      await checkAsked(app, "Bulk", `${width} c`);
      await app.evaluate("history.back(), true");
      await gone(app, '[role="alertdialog"]', "Back");
      assert.equal(await tileName(app), "Customer Ben, Selling at Wholesale");
      await sheetTap("b");
      await checkAsked(app, "Bulk", `${width} c again`);
      await answerWith(app, "Keep Bulk prices");
      assert.equal(await tileName(app), "Customer Ben, Selling at Bulk");

      // On a line: the question stands over the line; Escape and Back leave it unfolded, the sale sheet open.
      if (width < 768) await tap(app, "[data-sale-summary]");
      await unfold(app, 0);
      for (const leave of [() => escape(app), () => app.evaluate("history.back(), true")]) {
        await tap(app, '[data-line-level="d"]');
        await there(app, '[role="alertdialog"]', `${width}: the line asks`);
        await sleep(300);
        await shot(app, `${width}-ben-asked-line`);
        await checkAsked(app, "Distributor", `${width} line`);
        await leave();
        await gone(app, '[role="alertdialog"]', "left");
        await sleep(300);
        assert.equal((await lines(app))[0].expanded, "true", `${width}: still unfolded`);
        if (width < 768) assert.equal(await app.evaluate(`!!${q("[data-sale-sheet]")}`), true, "the sale sheet stays");
      }
      await tap(app, '[data-line-level="d"]');
      await answerWith(app, "Use Wholesale prices");
      await gone(app, "[data-line-levels]", "the line folds");
      assert.match((await lines(app))[0].name, /, Price level, Wholesale$/);
      assert.equal(await focusedTag(app), `${ITEM}, Price level, Wholesale`);
    });
  });
}

// The Customer sheet's choices on the phone, as drawn: the name at the left, the tick at the right.
const sheetRows = (app) => app.evaluate(`[...document.querySelectorAll("[data-sale-level]")].map((b) => { const r = b.getBoundingClientRect(), name = b.querySelector("span"), n = name.getBoundingClientRect(), tick = b.querySelector("svg")?.getBoundingClientRect();
  return { level: b.getAttribute("data-sale-level"), words: b.textContent, height: r.height, font: parseFloat(getComputedStyle(name).fontSize), lines: Math.round(n.height / parseFloat(getComputedStyle(name).lineHeight)),
    nameLeft: n.left - r.left, tickRight: tick ? r.right - tick.right : null, off: b.disabled }; })`);

async function checkSheet(app, count, label) {
  const drawn = await sheetRows(app), told = `${label}: ${JSON.stringify(drawn)}`;
  checkRows(await group(app, "[data-sale-level]"), count, 2, label);
  for (const row of drawn) {
    assert.ok(row.height >= 47.5 && row.height <= 56.5, `${told}: 48 to 56px`);
    assert.equal(row.font, 17, told);
    assert.ok(row.lines <= 2 && row.nameLeft < 14, `${told}: the name at the left, two lines at most`);
    assert.ok(row.tickRight === null || row.tickRight < 14, `${told}: the tick at the right`);
    assert.ok(row.words !== "Wholesale" || row.lines === 1, `${told}: a short name is not broken`);
  }
  const long = drawn.find((row) => row.level === "d");
  if (long) assert.equal(long.words, LONG, `${label}: the whole name is the button's text`);
}

async function openCustomerSheet(app, name, width) {
  await open(app, name, width, 800);
  await app.evaluate("history.back(), true");
  await gone(app, "[data-sale-sheet]", `${name} ${width}: the sale sheet closes`);
}
const levelsOnTile = async (app, label) => {
  await tap(app, "[data-customer-tile]");
  await there(app, "[data-sale-level]", `${label}: the levels`);
};

for (const width of [340, 360, 430]) {
  test(`${width}: the Customer sheet's levels in two columns: 2, 3, 5, a salesperson, money received`, { skip, timeout: 420_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS }, async (app) => {
      for (const [name, count] of [["two", 2], ["three", 3], ["five", 5]]) {
        await openCustomerSheet(app, name, width);
        await levelsOnTile(app, `${width}, ${count} levels`);
        await checkSheet(app, count, `${width}, ${count} levels`);
        if (count === 5) await shot(app, `sheet-${width}-5-levels`);
        // The tick beside a name in half a row: the name still stands whole.
        await tap(app, '[data-sale-level="w"]');
        await checkSheet(app, count, `${width}, ${count} levels, Wholesale ticked`);
        // Tab goes through them in the order they are read.
        await app.evaluate(`(${q('[data-sale-level="base"]')}.focus(), true)`);
        const order = [];
        for (let index = 0; index < count; index += 1) {
          order.push(await app.evaluate("document.activeElement.getAttribute('data-sale-level')"));
          await tab(app);
        }
        assert.deepEqual(order, ["base", "w", "d", "t", "s"].slice(0, count), `${width}: the keyboard's order`);
        await enlarged(app, true);
        checkRows(await group(app, "[data-sale-level]"), count, 1, `${width}, ${count} levels, text 1.3`);
        await enlarged(app, false);
      }

      await openCustomerSheet(app, "seller", width);
      await tap(app, "[data-customer-tile]");
      await waitFor(() => app.evaluate(`(() => { const el = [...document.querySelectorAll("[data-person-name]")].find((n) => n.textContent === "Ama"); if (!el) return false; el.closest("button").click(); return true; })()`), "Ama");
      await gone(app, "[data-customer-sheet]", `${width}: a customer closes the sheet`);
      await levelsOnTile(app, `${width}, salesperson`);
      await checkSheet(app, 2, `${width}, a salesperson with two levels`);

      await openCustomerSheet(app, "three", width);
      await app.steps(["^Next · ", "^Split payment$", "^Next$", "^Edit Cash amount$", "type:9", "^Save$", "^Back$"]);
      await app.evaluate("history.back(), true");
      await levelsOnTile(app, `${width}, money received`);
      await checkSheet(app, 3, `${width}, money received`);
      assert.deepEqual((await sheetRows(app)).map((row) => row.off), [false, true, true], `${width}: only the ticked one is not greyed`);
      const under = await app.evaluate(`(() => { const line = ${q("[data-money-received]")}.getBoundingClientRect(), all = ${q("[data-sale-levels]")}.getBoundingClientRect();
        return { words: ${q("[data-money-received]")}.textContent, below: line.top - Math.max(...[...document.querySelectorAll("[data-sale-level]")].map((b) => b.getBoundingClientRect().bottom)), width: line.width - all.width }; })()`);
      assert.equal(under.words, "Money is already received for this sale. Prices stay the same.");
      assert.ok(under.below >= 0 && Math.abs(under.width) < 1, `${width}: under the choices, full width ${JSON.stringify(under)}`);
    });
  });
}

test("340 and 1280: another sale level and another customer move only what they should; a salesperson's lines", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const width of [340, 1280]) {
      const close = async () => { if (width < 768) { await app.evaluate("history.back(), true"); await gone(app, "[data-sale-sheet]", "closed"); } };
      const show = async () => { if (width < 768) await tap(app, "[data-sale-summary]"); await there(app, "[data-cart-line]", "lines"); await sleep(300); };
      await open(app, "two", width, 800);
      await unfold(app, 0);
      await pickLevel(app, "w");
      await close();
      // Kofi buys at Retail only: the line's own level is asked about.
      await tap(app, "[data-customer-tile]");
      await waitFor(() => app.evaluate(`(() => { const el = [...document.querySelectorAll("[data-person-name]")].find((n) => n.textContent === "Kofi"); if (!el) return false; el.closest("button").click(); return true; })()`), "Kofi");
      await there(app, '[role="alertdialog"]', `${width}: the question`);
      await app.click("^Keep Wholesale prices$");
      await sleep(300);
      await show();
      const kept = await lines(app);
      assert.deepEqual(kept.map((line) => [line.button, line.name, line.pill !== null]), [[true, `${ITEM}, Price level, Wholesale`, true], [true, "Sugar 1kg, Price level, Retail", true], [true, "Rice, Price level, Retail", true]], `${width}: the owner still has every level`);
      await noSideways(app, width, `${width}, after Kofi`);

      await open(app, "seller", width, 800);
      assert.equal(await app.evaluate(`document.querySelectorAll("[data-line-tag]").length`), 0, `${width}: a salesperson with no customer has no tag`);
      await close();
      await tap(app, "[data-customer-tile]");
      await waitFor(() => app.evaluate(`(() => { const el = [...document.querySelectorAll("[data-person-name]")].find((n) => n.textContent === "Ama"); if (!el) return false; el.closest("button").click(); return true; })()`), "Ama");
      await sleep(300);
      await show();
      const theirs = await lines(app);
      assert.deepEqual(theirs.map((line) => [line.button, line.name.split(", ").at(-1)]), [[true, "Wholesale"], [true, "Wholesale"], [true, "Wholesale"]], `${width}: the base and theirs`);
      await noSideways(app, width, `${width}, salesperson`);
    }
  });
});
