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
const SEEDS = { none: setup, five: items(5), thirty: items(30) };
const skip = !browser && "no browser";

const openItems = async (app, seed, width, height = 800) => {
  await app.open(seed, width, height);
  await app.tab("Items"); // Items is a tab of the shell (layout_v2 point 5).
  await waitFor(() => app.evaluate(`Boolean(document.querySelector("main h1")) && !document.querySelector('main [role="status"]') && [...document.querySelectorAll("main button")].some((b) => /New( item)?$/.test(b.textContent.trim()))`), "39");
};

const TITLE_ROW = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const row = document.querySelector("[data-header-bar]");
  const [back, title, add] = [row.querySelector('button[aria-label="Back"]'), row.querySelector("[data-header-title]"), document.querySelector('main button[aria-label="New item"]')];
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height, cut: el.scrollWidth > el.clientWidth + 0.5 || el.scrollHeight > el.clientHeight + 0.5 }; };
  const style = getComputedStyle(add);
  return {
    back: box(back), title: box(title), add: box(add),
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

test("39 phone header: Back and My items, then a full-width New item button directly under it at 320, 340, 390 and 411px",{ skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [320, 340, 390, 411]) {
        const seed = "five";
        const at = `${seed} ${width}px`;
        await openItems(app, seed, width);
        const row = await app.evaluate(TITLE_ROW);
        assert.ok(row.back.right <= row.title.left, `${at}: in order, no overlap (${JSON.stringify(row)})`);
        assert.ok(row.title.height <= row.lineHeight + 1, `${at}: the title takes one line (${row.title.height})`);
        assert.equal(row.headerButtons, 1, `${at}: only Back in the header`);
        assert.ok(row.add.top >= row.back.bottom && row.add.top - row.back.bottom <= 16, `${at}: directly under the header`);
        for (const part of ["back", "title", "add"]) assert.ok(!row[part].cut && row[part].left >= 0 && row[part].right <= row.width + 0.5, `${at}: ${part} is whole (${JSON.stringify(row[part])})`);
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

test("39 phone, no items: one full-width New item button under Find item, none in the title row", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [340, 411]) {
      await openItems(app, "none", width);
      const found = await app.evaluate(`(() => {
        document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
        const search = document.querySelector("main input").closest("label").getBoundingClientRect();
        const add = [...document.querySelectorAll("main button")].filter((b) => /New( item)?$/.test(b.textContent.trim()));
        const r = add[0].getBoundingClientRect();
        return { count: add.length, inTitle: document.querySelectorAll("[data-header-bar] button").length - 1, text: add[0].textContent.trim(), border: getComputedStyle(add[0]).borderTopStyle, under: r.top - search.bottom, full: r.width - search.width, height: r.height, page: document.documentElement.scrollWidth - innerWidth };
      })()`);
      assert.deepEqual([found.count, found.inTitle, found.text, found.border], [1, 0, "+ New item", "solid"], `${width}px (never dashed)`);
      assert.ok(found.under >= 0 && found.under <= 16, `${width}px: directly under Find item (${found.under})`);
      assert.ok(Math.abs(found.full) < 0.5 && found.height >= 51.5 && found.page <= 0, `${width}px: full width (${JSON.stringify(found)})`);
      await app.click("^New item$|New item$");
      await waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent === "New item" && Boolean(document.querySelector("main form"))`), `${width}px: the New item form`);
    }
  });
});

test("39 phone: Find item, the filters and the list as one run; a filter counting 0 is dimmed and still tappable", { skip, timeout: 600_000 }, async () => {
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
      assert.deepEqual(before.chips.map((chip) => [chip.text, chip.dimmed]), [["All 5", false], ["Low stock 0", true], ["None left 1", false]]);
      const [, zero, some] = before.chips;
      // Soft look run 3 (prompt group 5): a dimmed filter is the secondary tint like any unselected chip (was a
      // lighter #CBD5E1 border and text). Kept: it is marked data-dimmed, never disabled, and still a 48px control.
      // 16b a (17 Dec 2026): the unselected look is white with the 1px #CBD5E1 hairline (the important classes of
      // the secondary look), not the old dimmed 2px #CBD5E1 border.
      assert.ok(new Set(zero.classes).has("bg-white") && new Set(zero.classes).has("border-edge-strong!") && !new Set(zero.classes).has("border-edge-strong"), `${width}: the dimmed chip is the secondary look`);
      assert.ok(zero.border === some.border && zero.color === some.color, `${width}: the same look as an unselected chip`);
      assert.ok(!zero.disabled && zero.height >= 47.5, `${width}: still a 48px control`);
      await app.click("^None left 1$");
      await waitFor(async () => (await read()).rows === 1, "None left");
      await app.click("^Low stock 0$");
      await waitFor(() => app.evaluate(`Boolean(document.querySelector('[data-item-filter="low"][aria-pressed="true"]')) && !/Item 0/.test(document.querySelector("main").textContent)`), "Low stock");
      assert.equal(await app.evaluate(`document.querySelector('[data-item-filter="low"]').hasAttribute("data-dimmed")`), false, `${width}: selected is not dimmed`);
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
  const hit = (el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); };
  const style = bar && getComputedStyle(bar);
  return {
    bar: bar && box(bar),
    look: bar && { position: style.position, background: style.backgroundColor, rule: style.borderTopWidth + " " + style.borderTopColor },
    buttons: bar ? [...bar.querySelectorAll("button")].map((b) => ({ ...box(b), text: b.textContent.trim(), look: b.dataset.look, background: getComputedStyle(b).backgroundColor, cut: b.scrollWidth > b.clientWidth + 0.5, hit: hit(b) })) : [],
    row: row && { ...box(row), hit: hit(row) },
    starter: starter && { ...box(starter), hit: hit(starter) },
    stockButtons: buttons.filter((b) => /^(Stock arrived|Count stock)$/.test(b.textContent.trim())).length,
    page: document.documentElement.scrollWidth - innerWidth,
    tabTop: document.querySelector("[data-tab-bar]")?.getBoundingClientRect().top ?? innerHeight,
    width: innerWidth, height: innerHeight
  };
})()`;

test("39 phone: Stock arrived and Count stock in a bottom bar; the list's end scrolls clear above it", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const check = (found, at) => {
      // V2-2 H: the bar is in the page column, directly ABOVE the tab bar (it was fixed to the screen bottom, under
      // the tab bar, so a tap on Stock arrived landed on the Items tab). Full width, its bottom on the top of the Sell
      // circle's 8px float clearance over the tab bar (V2-3b).
      assert.ok(Math.abs(found.bar.bottom + 8 - found.tabTop) < 1 && found.bar.left === 0 && Math.abs(found.bar.width - found.width) < 1, `${at}: the bar sits directly above the tab bar's 8px float clearance (${JSON.stringify(found.bar)}, tab bar at ${found.tabTop})`);
      assert.deepEqual(found.look, { position: "sticky", background: "rgb(255, 255, 255)", rule: "1px rgb(226, 232, 240)" }, at);
      assert.deepEqual(found.buttons.map((b) => b.text), ["Stock arrived", "Count stock"], at);
      for (const b of found.buttons) assert.ok(Math.abs(b.height - 48) < 0.5 && !b.cut && b.hit && b.look === "other" && b.background === TINT_BG, `${at}: ${JSON.stringify(b)}`);
      assert.ok(Math.abs(found.buttons[0].width - found.buttons[1].width) < 0.5, `${at}: equal widths`);
      assert.equal(found.stockButtons, 2, `${at}: only in the bar`);
      for (const part of ["row", "starter"]) assert.ok(found[part].bottom <= found.bar.top + 0.5 && found[part].top >= 0 && found[part].hit, `${at}: the last ${part} is whole above the bar (${JSON.stringify(found[part])})`);
      assert.ok(found.page <= 0, `${at}: no sideways scroll`);
    };
    for (const width of [340, 390, 411]) {
      await openItems(app, "thirty", width);
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-stock-chip]").length === 30`), "30 items");
      check(await app.evaluate(AT_END), `${width}px`);
      // The keyboard takes about half the screen: with Find item focused the end is still reachable.
      await openItems(app, "thirty", width, 420);
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-stock-chip]").length === 30`), "30 items");
      await app.evaluate(`document.querySelector("main input").focus()`);
      check(await app.evaluate(AT_END), `${width}px, keyboard`);

      await openItems(app, "none", width);
      const none = await app.evaluate(AT_END);
      assert.equal(none.bar, null, `${width}px: no bar without items`);
      assert.equal(none.stockButtons, 0, `${width}px: no stock buttons without items`);
    }
    await openItems(app, "thirty", 390);
    await app.click("^Stock arrived$");
    await waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent === "Stock arrived"`), "80");
    await openItems(app, "thirty", 390);
    await app.click("^Count stock$");
    await waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent === "Count stock"`), "81");
  });
});

test("39 wide at 768 and 1280: no bottom bar; the header row keeps its four buttons", { skip, timeout: 600_000 }, async () => {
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
      // A filter counting 0 is dimmed wide too (4 Dec 2026).
      assert.deepEqual(wide, { header: ["Stock arrived", "Count stock", "Add from starter list", "New item"], bar: 0, fixed: 0, dimmed: 1 }, `${width}px`);
    }
  });
});
