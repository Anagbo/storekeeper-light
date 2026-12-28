import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Price levels on the item form (Other prices), the customer forms (Price level) and the customers list (the
// level tag), in real Edge: phones (340, 360) and wide (768, 1024, 1280). Targets 48px or more, text 17px or more
// (the 13px helper line and the 15px tag apart), nothing wider than the page, and the wide keyboard path.
const LONG = "Distributors of the northern region area"; // the 40 characters a name may have
const SEED = `
  const shopId = await openFreshShop();
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await db.priceLevels.bulkAdd([level("base", null, 0, true), level("d", ${JSON.stringify(LONG)}, 1), level("w", "Wholesale", 2), level("t", "Trade", 3), level("s", "Staff", 4)]);
  await createProduct({ name: "Milo 400g", price: "12", cost: "9" });
  await recordCreditSale({ amountPesewas: 500, name: "Ama Serwaa Mensah", customerPriceLevelId: "d" });
  await recordCreditSale({ amountPesewas: 300, name: "Kofi" });
  window.__prices = async () => (await db.itemPrices.toArray()).map((price) => price.priceLevelId + ":" + price.pricePesewas).sort().join(" ");
  window.__levelOf = async (name) => (await db.customers.toArray()).find((customer) => customer.name === name)?.priceLevelId ?? "";`;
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
const scrollTo = (app, selector) => app.evaluate(`(${q(selector)}.scrollIntoView({ block: "center" }), true)`);
async function tap(app, selector) {
  await waitFor(() => app.evaluate(`(() => { const el = ${q(selector)}; if (!el || el.disabled) return false; el.click(); return true; })()`), selector);
  await sleep(200);
}
async function key(app, name, code, text) {
  await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: name, code: name, windowsVirtualKeyCode: code, ...(text && { text }) });
  await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: name, code: name, windowsVirtualKeyCode: code });
  await sleep(150);
}
const tab = (app) => key(app, "Tab", 9);
const enter = (app) => key(app, "Enter", 13, "\r");
// What has the focus: a field's accessible name, else the button's words.
const focused = (app) => app.evaluate(`(() => { const el = document.activeElement; return !el || el === document.body ? "body" : el.getAttribute("aria-label") || el.textContent.trim(); })()`);

// Every visible target and text of `scope`, and the page's width.
async function checkSizes(app, scope, width, label) {
  const found = await app.evaluate(`(() => {
    const scope = ${q(scope)};
    const shown = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
    const small = [...scope.querySelectorAll("button, [data-money-field]")].filter(shown)
      .filter((el) => el.getBoundingClientRect().height < 47.5).map((el) => (el.getAttribute("aria-label") || el.textContent || el.tagName) + " " + el.getBoundingClientRect().height);
    const outside = [...scope.querySelectorAll("*")].filter(shown)
      .filter((el) => { const r = el.getBoundingClientRect(); return r.left < -0.5 || r.right > innerWidth + 0.5; }).map((el) => el.tagName + " " + el.textContent.trim().slice(0, 30));
    const texts = [];
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!node.textContent.trim() || !shown(el) || el.closest(".sr-only")) continue;
      texts.push({ text: node.textContent.trim().slice(0, 30), size: parseFloat(getComputedStyle(el).fontSize),
        allowed: el.closest("[data-price-level-tag]") ? 15 : el.closest(".text-helper") ? 13 : 0 });
    }
    return { small, outside, texts, scrollWidth: document.documentElement.scrollWidth };
  })()`);
  assert.deepEqual(found.small, [], `${label}: targets 48px or more`);
  assert.deepEqual(found.outside, [], `${label}: nothing outside the page`);
  assert.ok(found.scrollWidth <= width, `${label}: no sideways scroll (${found.scrollWidth})`);
  for (const { text, size, allowed } of found.texts) assert.ok(allowed ? size === allowed : size >= 17, `${label}: ${text} is ${size}px`);
}

// The form's own price names the base level in the grey of "(optional)"; at 340 it may take a second line.
async function checkPriceTitle(app, width) {
  await there(app, "[data-price-title] span", `${width}: the price label with its level`);
  await scrollTo(app, "[data-price-title]");
  const drawn = await app.evaluate(`(() => { const title = ${q("[data-price-title]")}, mark = title.querySelector("span"), r = title.getBoundingClientRect();
    return { text: title.innerText.replace(/\\s+/g, " ").trim(), mark: mark.textContent, size: getComputedStyle(mark).fontSize, grey: getComputedStyle(mark).color !== getComputedStyle(title).color,
      left: r.left, right: r.right, whole: title.scrollWidth <= title.clientWidth, field: title.parentElement.querySelector("input").getAttribute("aria-label"), scrollWidth: document.documentElement.scrollWidth }; })()`);
  const told = `${width}: ${JSON.stringify(drawn)}`;
  assert.deepEqual([drawn.text, drawn.mark, drawn.size, drawn.grey], ["Selling price for one (Retail, default)", "(Retail, default)", "17px", true], told);
  assert.equal(drawn.field, "Selling price for one (Retail, default), Ghana cedis", told);
  assert.ok(drawn.left >= 0 && drawn.right <= width && drawn.whole && drawn.scrollWidth <= width, told);
  await shot(app, `${width}-item-price`);
}

async function checkSection(app, width) {
  await checkPriceTitle(app, width);
  await there(app, "[data-other-prices]", `${width}: Other prices`);
  await scrollTo(app, "[data-other-prices]");
  await checkSizes(app, "[data-other-prices]", width, `${width}: Other prices`);
  const drawn = await app.evaluate(`(() => { const box = ${q("[data-other-prices]")}; const helper = box.querySelector("[data-other-prices-helper]");
    const fields = [...box.querySelectorAll("[data-level-price]")].map((label) => { const name = label.querySelector("span").getBoundingClientRect(), field = label.querySelector("[data-money-field]").getBoundingClientRect();
      return { text: label.querySelector("span").textContent, nameBottom: name.bottom, left: field.left, right: field.right, top: field.top, height: field.height }; });
    const whole = box.querySelector("[data-other-prices-fields]").getBoundingClientRect();
    return { title: box.querySelector("h2, h3").textContent, helper: helper.textContent, size: parseFloat(getComputedStyle(helper).fontSize), fields, left: whole.left, right: whole.right }; })()`);
  assert.equal(drawn.title, "Other prices", `${width}`);
  assert.equal(drawn.helper, "Empty means the Retail price.");
  assert.equal(drawn.size, 13);
  assert.deepEqual(drawn.fields.map((field) => field.text), [`${LONG} price`, "Wholesale price", "Trade price", "Staff price"]);
  for (const field of drawn.fields) {
    assert.ok(field.height >= 55.5, `${width}: ${field.text} is ${field.height}px`);
    assert.ok(field.nameBottom <= field.top + 0.5, `${width}: ${field.text} is above its field`);
  }
  const [first, second, third] = drawn.fields;
  assert.ok(Math.abs(first.top - second.top) < 1 && second.left > first.right, `${width}: two columns`);
  assert.ok(third.top > first.top && Math.abs(third.left - first.left) < 1, `${width}: the next row`);
  assert.ok(Math.abs(first.left - drawn.left) < 1 && Math.abs(second.right - drawn.right) < 1, `${width}: the section spans the form`);
}

// The tag of the Owed list: only on the person with a level besides the base, pale, on the second line at the left
// (no due tag here: these debts have no date), inside the row, a long name cut with an ellipsis when it does not fit.
async function checkTags(app, width) {
  await there(app, "[data-price-level-tag]", `${width}: the tag`);
  const drawn = await app.evaluate(`(() => [...document.querySelectorAll("[data-owed-person]")].map((row) => {
    const tag = row.querySelector("[data-price-level-tag]"), opener = row.querySelector("[data-person-open], [data-owed-row]");
    if (!tag) return { label: opener.getAttribute("aria-label"), tag: null };
    const name = tag.querySelector("span"), r = tag.getBoundingClientRect(), inside = opener.getBoundingClientRect(), style = getComputedStyle(opener);
    return { label: opener.getAttribute("aria-label"), tag: { height: r.height, gap: r.left - inside.left - parseFloat(style.paddingLeft) - parseFloat(style.borderLeftWidth),
      past: r.right - (inside.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth)), pale: tag.getAttribute("data-selected") === "false",
      size: parseFloat(getComputedStyle(name).fontSize), cut: getComputedStyle(name).textOverflow === "ellipsis", icon: !!tag.querySelector("svg") } };
  }))()`);
  const tagged = drawn.filter((row) => row.tag);
  assert.equal(tagged.length, 1, `${width}: one tag`);
  assert.match(tagged[0].label, /Ama Serwaa Mensah.*, Distributors of the northern region area$/, `${width}: the row's name`);
  assert.doesNotMatch(drawn.find((row) => !row.tag).label, /,/);
  const { height, gap, past, pale, size, cut, icon } = tagged[0].tag;
  assert.ok(Math.abs(height - 32) < 0.5, `${width}: ${height}px high, as a due tag`);
  assert.ok(past <= 0.5, `${width}: inside the row (${past}px past it)`);
  assert.ok(Math.abs(gap) < 1, `${width}: at the left edge (${gap}px)`);
  assert.deepEqual([pale, size, cut, icon], [true, 15, true, true], `${width}: pale, 15px, cuts with an ellipsis, with its icon`);
  await checkSizes(app, "[data-owed-person]", width, `${width}: a row of the list`);
}

// The level part of the customer form: a tick per level besides the base, in order. ticked: those pressed.
async function checkChoices(app, width, ticked) {
  await there(app, "[data-customer-price-level]", `${width}: Price levels`);
  await scrollTo(app, "[data-customer-price-level]");
  await checkSizes(app, "[data-customer-price-level]", width, `${width}: Price levels`);
  const drawn = await app.evaluate(`(() => { const box = ${q("[data-customer-price-level]")};
    return { title: box.querySelector("span").textContent, helper: box.querySelector(".text-helper").textContent, names: [...box.querySelectorAll("[data-price-level-choice]")].map((b) => b.textContent.trim()),
      pressed: [...box.querySelectorAll("[data-price-level-choice][aria-pressed=true]")].map((b) => b.textContent.trim()), starts: box.querySelectorAll("[data-price-level-start]").length,
      group: box.querySelector("[role=group]").getAttribute("aria-labelledby") === box.querySelector("span").id }; })()`);
  assert.equal(drawn.title, "Price levels");
  assert.equal(drawn.helper, "Everyone can buy at Retail.");
  assert.deepEqual(drawn.names, [LONG, "Wholesale", "Trade", "Staff"], `${width}: by order, without the base`);
  assert.deepEqual(drawn.pressed, ticked, `${width}`);
  assert.equal(drawn.starts, ticked.length > 1 ? ticked.length : 0, `${width}: where sales start`);
  assert.equal(drawn.group, true);
}

// A shop with `count` levels besides Retail, the first of them with the 40-character name.
const seedLevels = (count) => `
  const shopId = await openFreshShop();
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await db.priceLevels.bulkAdd([level("base", null, 0, true), level("d", ${JSON.stringify(LONG)}, 1), level("w", "Wholesale", 2), level("t", "Trade", 3), level("s", "Staff", 4)].slice(0, ${count + 1}));
  await createProduct({ name: "Milo 400g", price: "12", cost: "9" });`;

// The Other prices fields as drawn, and the page.
const halves = (app) => app.evaluate(`(() => { const box = document.querySelector("[data-other-prices-fields]"), whole = box.getBoundingClientRect();
  return { width: whole.width, scrollWidth: document.documentElement.scrollWidth, fields: [...box.querySelectorAll("[data-level-price]")].map((label) => {
    const field = label.querySelector("[data-money-field]"), r = field.getBoundingClientRect(), input = field.querySelector("input"), symbol = field.querySelector("[data-money-symbol]"), words = label.querySelector("span");
    return { left: r.left - whole.left, right: r.right - whole.left, top: r.top, width: r.width, height: r.height, label: label.getBoundingClientRect().width,
      size: parseFloat(getComputedStyle(input).fontSize), symbolSize: parseFloat(getComputedStyle(symbol).fontSize), align: getComputedStyle(field).justifyContent,
      cut: input.scrollWidth > input.clientWidth + 0.5 || symbol.getBoundingClientRect().left < r.left - 0.5 || input.getBoundingClientRect().right > r.right + 0.5,
      labelSize: parseFloat(getComputedStyle(words).fontSize), lines: Math.round(words.getBoundingClientRect().height / parseFloat(getComputedStyle(words).lineHeight)), shown: input.value || input.placeholder }; }) }; })()`);

function assertColumns({ fields, width, scrollWidth }, columns, page, at) {
  const column = columns === 1 ? width : (width - 12) / 2;
  assert.ok(scrollWidth <= page, `${at}: no sideways scroll (${scrollWidth})`);
  fields.forEach((field, index) => {
    const told = `${at}: field ${index} ${JSON.stringify(field)}`;
    assert.ok(Math.abs(field.width - column) < 1 && Math.abs(field.label - column) < 1, `${told}: ${column}px wide`);
    assert.ok(Math.abs(field.left - (columns === 1 ? 0 : (index % 2) * (column + 12))) < 1, `${told}: its column`);
    // 3.5rem: 56px at the usual text size, taller with the text.
    assert.ok(field.height >= 55.5 && (field.size > 20 || field.height <= 56.5), `${told}: 56px high`);
    assert.ok(!field.cut, `${told}: the amount is whole`);
    assert.match(field.align, /end$/, `${told}: right aligned`);
    if (columns === 2 && index % 2) assert.ok(Math.abs(field.top - fields[index - 1].top) < 0.5, `${told}: starts with its neighbour`);
    if (index >= columns) assert.ok(field.top > fields[index - columns].top + 56, `${told}: the next row`);
  });
}

async function typeInto(app, id, value) {
  await app.evaluate(`(document.querySelector('[data-level-price="${id}"] input').focus(), true)`);
  await app.type(value);
  await sleep(150);
}

test("phone 340 to 430: Other prices in two columns, one column on a narrow page or with enlarged text; ₵99,999.99 is whole", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: { one: seedLevels(1), two: seedLevels(2), four: seedLevels(4) } }, async (app) => {
    for (const width of [340, 360, 393, 430]) {
      for (const [seed, count] of [["one", 1], ["two", 2], ["four", 4]]) {
        const at = `${width}, ${count} fields`;
        await app.open(seed, width, 780);
        await app.tab("Items");
        await app.click("Milo 400g");
        await there(app, "[data-other-prices]", at);
        await scrollTo(app, "[data-other-prices]");
        const empty = await halves(app);
        assert.equal(empty.fields.length, count, at);
        assertColumns(empty, 2, width, at);
        for (const field of empty.fields) {
          assert.deepEqual([field.shown, field.size, field.symbolSize, field.labelSize], ["12.00", 20, 20, 17], at);
          assert.ok(field.lines <= 2, `${at}: the label takes ${field.lines} lines`);
        }

        // Two neighbours with the longest amount asked for, as typed.
        for (const id of ["d", "w"].slice(0, count)) await typeInto(app, id, "99999.99");
        const full = await halves(app);
        assertColumns(full, 2, width, `${at}, typed`);
        for (const field of full.fields.slice(0, 2)) assert.deepEqual([field.shown, field.size], ["99999.99", 20], `${at}, typed`);
        if (count === 4) await shot(app, `${width}-other-prices-4`);

        // Text enlarged by 1.3: one column, nothing cut.
        await app.evaluate(`(document.documentElement.style.fontSize = "20.8px", true)`);
        await sleep(200);
        assertColumns(await halves(app), 1, width, `${at}, text 1.3`);
        await app.evaluate(`(document.documentElement.style.fontSize = "", true)`);
      }
    }

    // Narrower than 340px: one column.
    await app.open("four", 320, 780);
    await app.tab("Items");
    await app.click("Milo 400g");
    await there(app, "[data-other-prices]", "320");
    assertColumns(await halves(app), 1, 320, "320");

    // Tab goes left, right, then down, to the cost; with the height a keyboard leaves, the focused field is in sight.
    await app.open("four", 340, 420);
    await app.tab("Items");
    await app.click("Milo 400g");
    await there(app, "[data-other-prices]", "340, keyboard");
    await app.evaluate(`(document.querySelector("[data-price-title]").parentElement.querySelector("input").focus(), true)`);
    for (const next of [`${LONG} price`, "Wholesale price", "Trade price", "Staff price", "What you paid for one"]) {
      await tab(app);
      await sleep(250);
      assert.equal(await focused(app), `${next}, Ghana cedis`, "the Tab order");
      // A level field is in sight with its whole box; the cost field (unchanged, full width) with its number.
      const seen = await app.evaluate(`(() => { const el = document.activeElement, box = el.closest("[data-level-price] [data-money-field]") ?? el, r = box.getBoundingClientRect(), x = r.left + r.width / 2;
        const hits = [r.top + 2, r.bottom - 2].map((y) => document.elementFromPoint(x, y));
        return { whole: hits.every((hit) => box.contains(hit)), top: r.top, bottom: r.bottom, page: innerHeight, over: hits.map((hit) => hit ? hit.tagName + " " + (hit.textContent || "").trim().slice(0, 30) : "nothing") }; })()`);
      assert.ok(seen.whole, `${next}: not behind the Save bar or off the screen ${JSON.stringify(seen)}`);
    }
  });
});

test("phone 340 and 360: Other prices, Price level on a new person and a contact, the tag", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: { s: SEED } }, async (app) => {
    for (const width of [340, 360]) {
      await app.open("s", width, 780);
      await app.tab("Items");
      await app.click("Milo 400g");
      await checkSection(app, width);
      await shot(app, `${width}-item`);

      await app.tab("Owed");
      await checkTags(app, width);
      await shot(app, `${width}-owed`);
      await app.click("Add debt$");
      await app.click("New person$");
      await checkChoices(app, width, []);
      await shot(app, `${width}-new-person`);

      await app.tab("Owed");
      await app.click("^Open Ama");
      await app.click("Edit contact");
      await checkChoices(app, width, [LONG]);
      await checkSizes(app, "[aria-labelledby=contact-editor-title]", width, `${width}: Edit contact`);
      await shot(app, `${width}-contact`);
    }
  });
});

test("wide 768, 1024 and 1280: two columns, the keyboard path and the save, the tag and the contact dialog", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: { s: SEED } }, async (app) => {
    for (const width of [768, 1024, 1280]) {
      await app.open("s", width, 800);
      await app.tab("Items");
      await tap(app, "[data-item-row]");
      await checkSection(app, width);
      await shot(app, `${width}-item`);

      // Tab: Price, then the level fields in order, then the cost. Enter in a field does not save.
      await app.evaluate(`(document.querySelector("[data-items-pane] [data-money-field] input").focus(), true)`);
      for (const next of [LONG, "Wholesale", "Trade", "Staff"]) {
        await tab(app);
        assert.equal(await focused(app), `${next} price, Ghana cedis`, `${width}: the Tab order`);
      }
      await tab(app);
      assert.equal(await focused(app), "What you paid for one, Ghana cedis", `${width}: the cost after them`);
      await app.evaluate(`(document.querySelector('[data-level-price="w"] input').focus(), true)`);
      await app.type("10");
      await enter(app);
      assert.equal(await app.evaluate("window.__prices()"), "", `${width}: Enter in a field does not save`);
      await app.evaluate(`(document.querySelector("[data-items-pane] button[type=submit]").focus(), true)`);
      await enter(app);
      await waitFor(async () => await app.evaluate("window.__prices()") === "w:1000", `${width}: saved from the keyboard`);
      await waitFor(() => app.evaluate(`${q("[data-items-saved]")}.textContent === "Saved"`), `${width}: the quiet Saved line`);
      assert.equal(await app.evaluate(`${q('[data-level-price="w"] input')}.value`), "10.00", `${width}: the pane stays on what was saved`);
      assert.equal(await app.evaluate(`!!document.activeElement.closest("[data-items-pane]") || document.activeElement === document.body`), true, `${width}: the focus goes nowhere else`);

      await app.tab("Owed");
      await checkTags(app, width);
      await shot(app, `${width}-owed`);
      await app.click("^Open Ama");
      await app.click("Edit contact");
      await checkChoices(app, width, [LONG]);
      await checkSizes(app, "[aria-labelledby=contact-editor-title]", width, `${width}: Edit contact`);
      await shot(app, `${width}-contact`);
      // From the keyboard: Enter ticks a level, then picks where sales start; the form is not saved until Save.
      await app.evaluate(`(document.querySelector('[data-price-level-choice="d"]').focus(), true)`);
      await tab(app);
      assert.equal(await focused(app), "Wholesale", `${width}: the ticks follow each other`);
      await enter(app);
      await waitFor(() => app.evaluate(`${q('[data-price-level-choice="w"]')}.getAttribute("aria-pressed") === "true"`), `${width}: Enter ticks`);
      await checkChoices(app, width, [LONG, "Wholesale"]);
      await app.evaluate(`(document.querySelector('[data-price-level-choice="s"]').focus(), true)`);
      for (const next of [LONG, "Wholesale"]) {
        await tab(app);
        assert.equal(await focused(app), next, `${width}: then where sales start`);
      }
      await enter(app);
      await waitFor(() => app.evaluate(`${q('[data-price-level-start="w"]')}.getAttribute("aria-pressed") === "true"`), `${width}: Enter picks the start`);
      assert.equal(await app.evaluate(`window.__levelOf("Ama Serwaa Mensah")`), "d", `${width}: not saved yet`);
      await app.evaluate(`(document.querySelector("[aria-labelledby=contact-editor-title] button[type=submit]").focus(), true)`);
      await enter(app);
      await waitFor(async () => await app.evaluate(`window.__levelOf("Ama Serwaa Mensah")`) === "w", `${width}: saved`);
      await waitFor(() => app.evaluate(`!${q("#contact-editor-title")}`), `${width}: the dialog closes`);

      await app.click("Add debt$");
      await app.click("New person$");
      await checkChoices(app, width, []);
      await shot(app, `${width}-new-person`);
    }
  });
});
