import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { TINT_BG } from "./helpers/softLook.js";

// Wiring 39, PHONE LAYOUT (decided 2 Dec 2026, option B), in a real browser.
const setup = `await setPreference("posSetupCompleted", true);`;
const items = (count) => `${setup}
  for (let n = 1; n <= ${count}; n += 1) {
    await createProduct({ name: "Item " + String(n).padStart(2, "0"), pricePesewas: 500, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 5000, countedQuantityMilli: n === 1 ? 0 : 20000 } });
  }`;
// twenty: the most with the starter list button (rules_global.items_page point 4; it was thirty).
const SEEDS = { none: setup, five: items(5), twenty: items(20) };
const skip = !browser && "no browser";

const openItems = async (app, seed, width, height = 800) => {
  await app.open(seed, width, height);
  await app.tab("Items"); // Items is a tab of the shell (layout_v2 point 5).
  await waitFor(() => app.evaluate(`Boolean(document.querySelector("main h1")) && !document.querySelector('main [role="status"]') && [...document.querySelectorAll("main button")].some((b) => /New( item)?$/.test(b.textContent.trim()))`), "39");
};

const TITLE_ROW = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const row = document.querySelector("[data-header-bar]");
  const [title, add] = [row.querySelector("[data-header-title]"), document.querySelector('main button[aria-label="New item"]')];
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height, cut: el.scrollWidth > el.clientWidth + 0.5 || el.scrollHeight > el.clientHeight + 0.5 }; };
  const style = getComputedStyle(add);
  return {
    row: box(row), title: box(title), add: box(add),
    lineHeight: parseFloat(getComputedStyle(title).lineHeight),
    text: add.innerText.replace(/\\s+/g, " ").trim(),
    background: style.backgroundColor,
    headerButtons: row.querySelectorAll("button").length,
    full: add.getBoundingClientRect().width - row.getBoundingClientRect().width,
    count: [...document.querySelectorAll("main button")].filter((b) => /New( item)?$/.test(b.textContent.trim())).length,
    page: document.documentElement.scrollWidth - innerWidth,
    width: innerWidth
  };
})()`;

// sweep_30b point 22 (24 Dec 2026): Items is a tab, like Sell: no Back in its header (it had one).
test("39 phone header: Items with no Back, then a full-width New item button directly under it at 320, 340, 390 and 411px", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [320, 340, 390, 411]) {
        const seed = "five";
        const at = `${seed} ${width}px`;
        await openItems(app, seed, width);
        const row = await app.evaluate(TITLE_ROW);
        assert.ok(row.title.height <= row.lineHeight + 1, `${at}: the title takes one line (${row.title.height})`);
        assert.equal(row.headerButtons, 0, `${at}: no button in the header`);
        assert.ok(row.add.top >= row.row.bottom && row.add.top - row.row.bottom <= 16, `${at}: directly under the header`);
        for (const part of ["title", "add"]) assert.ok(!row[part].cut && row[part].left >= 0 && row[part].right <= row.width + 0.5, `${at}: ${part} is whole (${JSON.stringify(row[part])})`);
        assert.ok(Math.abs(row.full) < 0.5 && row.add.height >= 51.5, `${at}: full width, 48px or more (${row.add.height})`);
        assert.equal(row.text, "+ New item", at);
        // Point 13 (17 Dec 2026): the add button is the secondary tint (was white with a dashed border).
        assert.equal(row.background, "rgb(255, 255, 255)", `${at}: the secondary white (16b a, was the tint #EEF5F0)`);
        assert.equal(row.count, 1, `${at}: one New item button`);
        assert.ok(row.page <= 0, `${at}: no sideways scroll`);
        await app.click("^New item$");
        await waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent === "New item" && Boolean(document.querySelector("main form"))`), `${at}: the New item form`);
    }
  });
});

// rules_global.items_page point 3 (24 Dec 2026): the panel replaced Find item and the two dashed buttons.
test("39 phone, no items: one panel with the two buttons one under the other, none in the title row", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [340, 411]) {
      await openItems(app, "none", width);
      const found = await app.evaluate(`(() => {
        document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
        const buttons = [...document.querySelectorAll("main button")];
        const [starter, upload, add] = buttons.map((b) => b.getBoundingClientRect());
        const hint = document.querySelector("[data-empty-hint]").getBoundingClientRect();
        return { inputs: document.querySelectorAll("main input").length, inTitle: document.querySelectorAll("[data-header-bar] button").length, texts: buttons.map((b) => b.textContent.trim()), gaps: [starter.top - hint.bottom, upload.top - starter.bottom, add.top - upload.bottom], widths: [starter.width, upload.width, add.width, hint.width], heights: [starter.height, upload.height, add.height], page: document.documentElement.scrollWidth - innerWidth };
      })()`);
      assert.deepEqual([found.inputs, found.inTitle, found.texts], [0, 0, ["Add from starter list", "Upload items", "+ New item"]], `${width}px`);
      assert.ok(found.gaps.every((gap) => gap >= 8 && gap <= 16), `${width}px: under the hint and each other (${found.gaps})`);
      assert.ok(found.widths.every((one) => Math.abs(one - found.widths[0]) < 0.5) && found.heights.every((one) => one >= 51.5) && found.page <= 0, `${width}px: as wide as the panel (${JSON.stringify(found)})`);
      await app.click("^New item$|New item$");
      await waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent === "New item" && Boolean(document.querySelector("main form"))`), `${width}px: the New item form`);
    }
  });
});

// rules_global.list_limit: five rows first; these cases need the whole list, so Show more until it is all drawn.
const showAll = (app) => waitFor(() => app.evaluate(`(() => { const b = document.querySelector("[data-show-more]"); b?.click(); return !b; })()`), "every row shows");

test("39 phone: Find item, the count tiles and the list as one run; a filter counting 0 looks like the others and is still tappable",{ skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [340, 411]) {
      await openItems(app, "five", width);
      const read = () => app.evaluate(`(() => {
        document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
        const search = document.querySelector("main input");
        const chips = [...document.querySelectorAll("[data-item-filter]")];
        const rows = [...document.querySelectorAll("main button")].filter((b) => /^Item [0-9]/.test(b.textContent));
        const all = [...document.querySelectorAll("main input, main button")];
        const between = all.slice(all.indexOf(search) + 1, all.indexOf(chips[0]));
        return {
          between: between.map((el) => el.getAttribute("aria-label") || el.textContent).filter((text) => !/clear/i.test(text)),
          afterChips: all.indexOf(rows[0]) - all.indexOf(chips.at(-1)),
          gap: chips[0].getBoundingClientRect().top - search.closest("label").getBoundingClientRect().bottom,
          rows: rows.length,
          chips: chips.map((chip) => { const cs = getComputedStyle(chip); return { text: chip.textContent.trim(), dimmed: chip.hasAttribute("data-dimmed"), classes: chip.className.split(" "), border: cs.borderTopColor, color: cs.color, disabled: chip.disabled, height: chip.getBoundingClientRect().height }; })
        };
      })()`);
      const before = await read();
      assert.deepEqual(before.between, [], `${width}: nothing between Find item and the filters`);
      assert.equal(before.afterChips, 1, `${width}: the first row follows the filters`);
      assert.ok(before.gap >= 0 && before.gap <= 12, `${width}: the filters are directly under Find item (${before.gap})`);
      // rules_global.count_tiles: the number over the label, as on Owed; a count of 0 is not dimmed.
      assert.deepEqual(before.chips.map((chip) => [chip.text, chip.dimmed]), [["5All", false], ["0Low stock", false], ["1None left", false]]);
      const [, zero, some] = before.chips;
      assert.ok(zero.border === some.border && zero.color === some.color, `${width}: the same look as another unselected tile`);
      assert.ok(!zero.disabled && zero.height >= 55.5, `${width}: a 56px control`);
      await app.click("^None left$");
      await waitFor(async () => (await read()).rows === 1, "None left");
      await app.click("^Low stock$");
      await waitFor(() => app.evaluate(`Boolean(document.querySelector('[data-item-filter="low"][aria-pressed="true"]')) && !/Item 0/.test(document.querySelector("main").textContent)`), "Low stock");
    }
  });
});

// Scrolls everything that scrolls to its end, then reads the bar and what sits at the end of the list.
const AT_END = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  for (const el of [document.scrollingElement, ...document.querySelectorAll("*")]) if (el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight;
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const buttons = [...document.querySelectorAll("main button")];
  const bar = document.querySelector("[data-stock-buttons]");
  const row = buttons.filter((b) => /^Item [0-9]/.test(b.textContent)).at(-1);
  const starter = buttons.find((b) => /Add from starter list$/.test(b.textContent.trim()));
  const upload = buttons.find((b) => b.textContent.trim() === "Upload items");
  const hit = (el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); };
  const style = bar && getComputedStyle(bar);
  return {
    bar: bar && box(bar),
    look: bar && { position: style.position, background: style.backgroundColor, rule: style.borderTopWidth + " " + style.borderTopColor },
    buttons: bar ? [...bar.querySelectorAll("button")].map((b) => ({ ...box(b), text: b.textContent.trim(), look: b.dataset.look, background: getComputedStyle(b).backgroundColor, cut: b.scrollWidth > b.clientWidth + 0.5, hit: hit(b) })) : [],
    row: row && { ...box(row), hit: hit(row) },
    starter: starter && { ...box(starter), hit: hit(starter) },
    upload: upload && { ...box(upload), hit: hit(upload) },
    stockButtons: buttons.filter((b) => /^(Stock arrived|Count stock)$/.test(b.textContent.trim())).length,
    page: document.documentElement.scrollWidth - innerWidth,
    tabTop: document.querySelector("[data-tab-bar]")?.getBoundingClientRect().top ?? innerHeight,
    width: innerWidth, height: innerHeight
  };
})()`;

test("39 phone: Stock arrived and Count stock in a bottom bar; the list's end scrolls clear above it", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    // Upload items ends the list, under the starter list (items_page point 4, 29 Dec 2026); in half a screen the last row
    // is above both, and no longer in view with them.
    const check = (found, at, parts = ["row", "starter", "upload"]) => {
      // V2-2 H: the bar is in the page column, directly ABOVE the tab bar (it was fixed to the screen bottom, under
      // the tab bar, so a tap on Stock arrived landed on the Items tab). Full width, its bottom on the top of the Sell
      // circle's 8px float clearance over the tab bar (V2-3b).
      assert.ok(Math.abs(found.bar.bottom + 8 - found.tabTop) < 1 && found.bar.left === 0 && Math.abs(found.bar.width - found.width) < 1, `${at}: the bar sits directly above the tab bar's 8px float clearance (${JSON.stringify(found.bar)}, tab bar at ${found.tabTop})`);
      assert.deepEqual(found.look, { position: "sticky", background: "rgb(255, 255, 255)", rule: "1px rgb(226, 232, 240)" }, at);
      assert.deepEqual(found.buttons.map((b) => b.text), ["Stock arrived", "Count stock"], at);
      for (const b of found.buttons) assert.ok(Math.abs(b.height - 48) < 0.5 && !b.cut && b.hit && b.look === "other" && b.background === TINT_BG, `${at}: ${JSON.stringify(b)}`);
      assert.ok(Math.abs(found.buttons[0].width - found.buttons[1].width) < 0.5, `${at}: equal widths`);
      assert.equal(found.stockButtons, 2, `${at}: only in the bar`);
      for (const part of parts) assert.ok(found[part].bottom <= found.bar.top + 0.5 && found[part].top >= 0 && found[part].hit, `${at}: the last ${part} is whole above the bar (${JSON.stringify(found[part])})`);
      assert.ok(found.page <= 0, `${at}: no sideways scroll`);
    };
    for (const width of [340, 390, 411]) {
      await openItems(app, "twenty", width);
      await showAll(app);
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-stock-chip]").length === 20`), "20 items");
      check(await app.evaluate(AT_END), `${width}px`);
      // The keyboard takes about half the screen: with Find item focused the end is still reachable.
      await openItems(app, "twenty", width, 420);
      await showAll(app);
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-stock-chip]").length === 20`), "20 items");
      await app.evaluate(`document.querySelector("main input").focus()`);
      check(await app.evaluate(AT_END), `${width}px, keyboard`, ["starter", "upload"]);

      await openItems(app, "none", width);
      const none = await app.evaluate(AT_END);
      assert.equal(none.bar, null, `${width}px: no bar without items`);
      assert.equal(none.stockButtons, 0, `${width}px: no stock buttons without items`);
    }
    await openItems(app, "twenty", 390);
    await app.click("^Stock arrived$");
    await waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent === "Stock arrived"`), "80");
    await openItems(app, "twenty", 390);
    await app.click("^Count stock$");
    await waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent === "Count stock"`), "81");
  });
});

test("39 wide at 768 and 1280: no bottom bar; the header row keeps its three buttons", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [768, 1280]) {
      await app.open("five", width, 800);
      await app.click("^Items$");
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-row]").length === 5`), "39 wide");
      const wide = await app.evaluate(`({
        header: [...document.querySelectorAll("[data-items-top] button")].map((b) => b.getAttribute("aria-label") || b.textContent.replace("+", "").trim()),
        bar: document.querySelectorAll("[data-stock-buttons]").length,
        fixed: [...document.querySelectorAll("main *")].filter((el) => getComputedStyle(el).position === "fixed").length,
        dimmed: document.querySelectorAll("[data-dimmed]").length
      })`);
      // rules_global.count_tiles: no tile is dimmed, wide neither.
      // The starter list went to the foot of the list (items_page point 4, 29 Dec 2026).
      assert.deepEqual(wide, { header: ["Stock arrived", "Count stock", "New item"], bar: 0, fixed: 0, dimmed: 0 }, `${width}px`);
    }
  });
});
