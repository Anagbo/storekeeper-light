import assert from "node:assert/strict";
import test from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { picture, shopItems } from "./helpers/uploadScreen.js";
import { assertFits, LAYOUT } from "./helpers/uploadSizes.js";

// rules_global.items_page point 4 (30 Dec 2026, picture items-phone-top-row, version 2) in a real browser: on the phone
// the three ways to add an item stand in one row under the title, and that row and Find item stay in view under the shop
// bar while the items scroll. With $env:UPLOAD_PICTURES = "1" the states are also kept as pictures.

const PHONES = [["340", 340, 667], ["360", 360, 740], ["393", 393, 852], ["412", 412, 915]];
const LONG = ["+ New item", "Starter list", "Upload"];
const SHORT = ["+ New", "Starter", "Upload"];
const NAMES = ["New item", "Add from starter list", "Upload items"];

const SEEN = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const area = document.querySelector("[data-page-area]");
  const row = document.querySelector("[data-add-row]");
  const find = document.querySelector("[data-find-row] label");
  const pen = document.createElement("canvas").getContext("2d");
  const wordsOf = (el, text) => { const look = getComputedStyle(el); pen.font = look.fontWeight + " " + look.fontSize + " " + look.fontFamily; return pen.measureText(text).width; };
  const bar = document.querySelector("main [data-stock-buttons]");
  const top = find.getBoundingClientRect().bottom + 8;
  const rows = [...document.querySelectorAll("main [data-item-name]")].map((el) => box(el.closest("button, div.rounded-2xl")));
  return {
    area: box(area), scrolled: area.scrollTop, title: box(document.querySelector("main h1")).bottom,
    form: row?.dataset.addRow ?? null, row: row && box(row), find: box(find), bar: bar && box(bar),
    // What the three buttons need at the least with the long words: the words, the icon and its gap, 8px and the line at
    // each side, and the gaps between them.
    need: row && ${JSON.stringify(LONG)}.reduce((sum, text) => sum + wordsOf(row.querySelector("button"), text), 0),
    buttons: row && [...row.querySelectorAll("button")].map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const words = range.getBoundingClientRect();
      const icon = el.querySelector("svg")?.getBoundingClientRect();
      return { ...box(el), text: el.textContent.trim(), name: el.getAttribute("aria-label"), icon: !!icon, dashed: getComputedStyle(el).borderTopStyle === "dashed", line: parseFloat(getComputedStyle(el).borderLeftWidth), gap: parseFloat(getComputedStyle(el).columnGap) || 0, spare: Math.min(words.left - el.getBoundingClientRect().left, el.getBoundingClientRect().right - words.right), wordsHigh: words.height };
    }),
    whole: rows.filter((r) => r.top >= top - 8 && r.bottom <= (bar ? bar.getBoundingClientRect().top : area.getBoundingClientRect().bottom)).length,
    rows: rows.length, last: rows.at(-1) ?? null,
    after: [...document.querySelectorAll("main [data-list-buttons] button")].map((el) => el.textContent.trim())
  };
})()`;
const seen = (app) => app.evaluate(SEEN);
const size = async (app, width, height) => {
  await app.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
  await waitFor(() => app.evaluate(`innerWidth === ${width} && innerHeight === ${height}`), `${width}x${height}`);
  await sleep(150);
};
const scroll = async (app, to) => {
  await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = ${to}, true)`);
  await sleep(80);
};
const END = 1e6;
const itemsPage = async (app, name, width = 340, height = 667) => {
  await app.open(name, width, height);
  await app.tab("Items");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-find-row] label")`), "Items");
};
const everyItem = (app) => waitFor(() => app.evaluate(`(() => { const more = document.querySelector("[data-show-more]"); more?.click(); return !more; })()`), "every item", 60_000);
const options = { skip: browser ? false : "no browser", timeout: 600_000 };

function assertRow({ row, buttons, form }, where) {
  assert.deepEqual(buttons.map(({ text }) => text), form === "long" ? LONG : SHORT, where);
  assert.deepEqual(buttons.map(({ name }) => name), NAMES, `${where}: read aloud`);
  assert.deepEqual(buttons.map(({ icon }) => icon), [false, false, form === "long"], `${where}: the icon`);
  assert.equal(new Set(buttons.map(({ top }) => Math.round(top))).size, 1, `${where}: one row`);
  assert.ok(Math.abs(buttons[0].left - row.left) < 0.6 && Math.abs(buttons[2].right - row.right) < 0.6, `${where}: together the full width`);
  for (const { text, height, spare, dashed, line, wordsHigh } of buttons) {
    assert.equal(Math.round(height), 48, `${where}: ${text}`);
    assert.ok(spare - line >= 7.9, `${where}: ${text} has ${spare - line}px free at a side`);
    assert.ok(wordsHigh < 32, `${where}: ${text} on one line`);
    assert.equal(dashed, false, `${where}: ${text} is not dashed`);
  }
  if (form === "short") assert.ok(Math.max(...buttons.map(({ width }) => width)) - Math.min(...buttons.map(({ width }) => width)) < 0.6, `${where}: three equal buttons`);
}

test("Items on the phone: the row under the title, its form by the width there is", options, async () => {
  await withEdgeApp({ seeds: { one: shopItems(1), many: shopItems(216) } }, async (app) => {
    for (const [name, count] of [["one", 1], ["many", 216]]) {
      await itemsPage(app, name);
      for (const [label, width, height] of PHONES) {
        const where = `${count} items ${label}`;
        await size(app, width, height);
        const now = await seen(app);
        assertFits(await app.evaluate(LAYOUT), where);
        assertRow(now, where);
        assert.ok(now.title <= now.row.top && now.row.bottom < now.find.top, `${where}: title, row, Find item`);
        assert.deepEqual(now.after, count > 5 ? ["Show more"] : [], `${where}: after the list`);
        console.log(`${where}: ${now.form}, the words alone ${Math.round(now.need * 10) / 10}px of ${now.row.width}px; free at a side ${now.buttons.map(({ spare, line }) => Math.round((spare - line) * 10) / 10).join(", ")}`);
        await picture(app, `items-row-${count}-${label}`);
      }
    }
    // Every width between: the long words as soon as all three have 8px at each side.
    const forms = [];
    for (let width = 320; width <= 430; width += 2) {
      await app.send("Emulation.setDeviceMetricsOverride", { width, height: 740, deviceScaleFactor: 2, mobile: true });
      await waitFor(() => app.evaluate(`innerWidth === ${width}`), `${width}px`);
      await sleep(60);
      const now = await seen(app);
      if (width >= 340) assertRow(now, `${width}px`);
      const [{ line, gap }] = now.buttons;
      const needs = now.need + 22 + gap + 6 * (8 + line) + 16;
      forms.push([width, now.form, Math.round((now.row.width - needs) * 10) / 10]);
    }
    console.log(`form by width (px left over with the long words): ${forms.map((one) => one.join(" ")).join("; ")}`);
    for (const [width, form, left] of forms) if (Math.abs(left) > 2) assert.equal(form, left > 0 ? "long" : "short", `${width}px: ${left}px left over`);
  });
});

test("No jump from one form to the other while Items opens", options, async () => {
  await withEdgeApp({ seeds: { many: shopItems(20) } }, async (app) => {
    for (const [label, width, height] of PHONES) {
      await app.open("many", width, height);
      await app.evaluate(`(() => { window.__forms = []; const look = () => { const form = document.querySelector("[data-add-row]")?.dataset.addRow; if (form) window.__forms.push(form); requestAnimationFrame(look); }; requestAnimationFrame(look); return true; })()`);
      await app.tab("Items");
      await waitFor(() => app.evaluate("window.__forms.length > 20"), `${label}: 20 pictures of the row`);
      assert.equal(await app.evaluate("new Set(window.__forms).size"), 1, `${label}: one form from the first picture`);
    }
  });
});

test("The row and Find item stay in view while 216 items scroll", options, async () => {
  await withEdgeApp({ seeds: { many: shopItems(216) } }, async (app) => {
    await itemsPage(app, "many");
    await everyItem(app);
    const stuck = (now, where) => {
      assert.ok(Math.abs(now.row.top - now.area.top - 8) < 1, `${where}: the row is under the shop bar (${now.row.top - now.area.top}px)`);
      assert.ok(now.find.top > now.row.bottom && now.find.bottom < now.area.top + 140, `${where}: Find item under it`);
      assert.ok(now.title <= now.area.top, `${where}: the title is gone`);
    };
    // Nothing shines through: from the shop bar to 6px under Find item no point belongs to an item.
    const through = () => app.evaluate(`(() => { const area = document.querySelector("[data-page-area]").getBoundingClientRect(); const end = document.querySelector("[data-find-row] label").getBoundingClientRect().bottom + 6; const found = []; for (let y = area.top + 1; y < end; y += 3) for (const x of [2, 20, 170, innerWidth - 12]) if (!document.elementFromPoint(x, y)?.closest("[data-sell-stuck]")) found.push([x, y]); return found; })()`);
    for (const [label, width, height] of PHONES) {
      const where = `216 items ${label}`;
      await size(app, width, height);
      for (const to of [700, END]) {
        await scroll(app, to);
        const now = await seen(app);
        stuck(now, where);
        const uncovered = await through();
        assert.equal(uncovered.length, 0, `${where}: no row shines through ${JSON.stringify(uncovered)}`);
        assert.ok(now.bar.bottom <= now.area.bottom + 0.5, `${where}: Stock arrived and Count stock in view`);
        if (to !== END) continue;
        assert.equal(now.rows, 216);
        assert.ok(now.last.bottom <= now.bar.top, `${where}: the last item is above the bar`);
        assert.deepEqual(now.after, ["Show less"], where);
        // At the very end Show less takes a place too, so also the most there is in the middle of the list.
        await picture(app, `items-row-216-${label}-end`);
        await scroll(app, 3000);
        console.log(`${where} (${width}x${height}): ${now.whole} whole items in view at the end of the list, ${(await seen(app)).whole} in the middle`);
      }
    }

    // The offline strip pushes both down, with no gap.
    await size(app, 340, 667);
    await scroll(app, 3000);
    await app.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-sync-strip]")`), "the strip");
    const strip = await app.evaluate(`document.querySelector("[data-sync-strip]").getBoundingClientRect().bottom`);
    const under = await seen(app);
    assert.ok(Math.abs(under.area.top - strip) < 1, "the page starts under the strip");
    stuck(under, "with the strip");
    await picture(app, "items-row-216-340-strip");
    await app.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

    // The keyboard's focus is never behind the rows or the bar.
    for (const at of [40, 39, 38, 37, 36, 35, 60, 61, 62, 63, 64, 65, 66]) {
      await app.evaluate(`(document.querySelectorAll("main [data-item-name]")[${at}].closest("button").focus({ focusVisible: true }), true)`);
      await sleep(60);
      const place = await app.evaluate(`(() => { const r = document.activeElement.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, visible: document.activeElement.matches(":focus-visible") }; })()`);
      const now = await seen(app);
      assert.ok(place.visible, "a focus of the keyboard");
      assert.ok(place.top >= now.find.bottom && place.bottom <= now.bar.top, `item ${at} is between the rows and the bar: ${JSON.stringify(place)}`);
    }
  });
});

test("Find item alone while it is typed in and in a low window; the row stays while searching", options, async () => {
  await withEdgeApp({ seeds: { many: shopItems(216), seller: shopItems(30, { role: "salesperson" }) } }, async (app) => {
    await itemsPage(app, "many", 360, 740);
    await everyItem(app);
    await scroll(app, 3000);
    const before = await seen(app);
    const rowTop = (at) => app.evaluate(`document.querySelectorAll("main [data-item-name]")[${at}].getBoundingClientRect().top`);
    const place = await rowTop(60);
    const findOnly = (now, where) => {
      assert.ok(now.row.bottom <= now.area.top, `${where}: the row is not in view`);
      assert.ok(Math.abs(now.find.top - now.area.top - 8) < 1, `${where}: Find item is under the shop bar`);
    };
    await app.evaluate(`(document.querySelector("[data-find-row] input").focus({ preventScroll: true }), true)`);
    await sleep(100);
    findOnly(await seen(app), "typing");
    assert.ok(Math.abs(await rowTop(60) - place) < 1, "the items did not move");
    await picture(app, "items-row-216-360-typing");
    await app.evaluate(`(document.activeElement.blur(), true)`);
    await waitFor(async () => Math.abs((await seen(app)).row.top - before.row.top) < 1, "the row is back");
    assert.ok(Math.abs(await rowTop(60) - place) < 1, "the items did not move");

    // A tap on the item right under Find item while it has the focus opens that item, not the button that comes back.
    await app.evaluate(`(document.querySelector("[data-find-row] input").focus({ preventScroll: true }), true)`);
    await sleep(100);
    // The list is moved so that an item begins right under Find item: where the row comes back.
    const target = await app.evaluate(`(() => { const under = document.querySelector("[data-find-row] label").getBoundingClientRect().bottom + 10; const row = document.querySelectorAll("main [data-item-name]")[60].closest("button"); document.querySelector("[data-page-area]").scrollTop += row.getBoundingClientRect().top - under; const r = row.getBoundingClientRect(); return { x: r.left + 40, y: r.top + 20, name: row.querySelector("[data-item-name]").textContent }; })()`);
    await sleep(100);
    assert.ok(target.y < before.find.bottom, `the tap (${target.y}) is where Find item comes back (${before.find.bottom})`);
    await app.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: target.x, y: target.y }] });
    await app.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await waitFor(() => app.evaluate(`[...document.querySelectorAll("main input")].some((el) => el.value === ${JSON.stringify(target.name)})`), `the form of ${target.name}`);
    await app.evaluate("history.back(), true");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-find-row] label")`), "Items again");

    // A window less than 500px high.
    await size(app, 360, 480);
    await scroll(app, 3000);
    findOnly(await seen(app), "480px high");
    await size(app, 360, 740);

    // Searching: with a match, without one, and a filter without items.
    await scroll(app, 0);
    await app.evaluate(`(document.querySelector("[data-find-row] input").focus(), true)`);
    await app.type("item 01");
    await waitFor(async () => (await seen(app)).rows === 5, "the first five found");
    assertRow(await seen(app), "searching");
    await app.type("zzz");
    await waitFor(async () => (await seen(app)).rows === 0, "nothing found");
    assertRow(await seen(app), "nothing found");
    await itemsPage(app, "many", 360, 740);
    await app.evaluate(`(document.querySelector('[data-item-filter="none"]').click(), true)`);
    await waitFor(async () => (await seen(app)).rows === 0, "None left is empty");
    assertRow(await seen(app), "a filter without items");

    // Without edit_items: no row; Find item stays in view alone.
    await itemsPage(app, "seller", 340, 667);
    await everyItem(app);
    await scroll(app, END);
    const seller = await seen(app);
    assert.equal(seller.row, null);
    assert.ok(Math.abs(seller.find.top - seller.area.top - 8) < 1, "a salesperson: Find item stays");
  });
});

test("Back from an item, and Save: the same place in the list, with the same search", options, async () => {
  await withEdgeApp({ seeds: { many: shopItems(216) } }, async (app) => {
    await itemsPage(app, "many", 360, 740);
    const more = async (times) => { for (let tap = 0; tap < times; tap += 1) { await app.evaluate(`(document.querySelector("[data-show-more]").click(), true)`); await sleep(40); } };
    const openItem = async (at) => {
      await app.evaluate(`(document.querySelectorAll("main [data-item-name]")[${at}].closest("button").click(), true)`);
      await waitFor(() => app.evaluate(`!document.querySelector("[data-find-row]")`), "the item");
    };
    const again = async (then, where) => {
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-find-row]")`), "Items again").catch(async (error) => { throw new Error(`${where}: ${error.message}; shown: ${await app.evaluate(`document.body.innerText.slice(0, 600)`)}`); });
      await sleep(300);
      const now = await seen(app);
      assert.deepEqual([now.rows, Math.round(now.scrolled)], [then.rows, Math.round(then.scrolled)], where);
    };
    await more(8);
    await scroll(app, 1500);
    const then = await seen(app);
    assert.equal(then.rows, 45);
    await openItem(25);
    await app.click("^Back$");
    await again(then, "Back");
    await openItem(25);
    await app.evaluate("history.back(), true");
    await again(then, "the phone’s own Back");
    await openItem(25);
    await app.click("^Save$");
    await again(then, "Save");

    // Another way out and Back starts at the top, as before.
    await app.click("^Count stock$");
    await waitFor(() => app.evaluate(`!document.querySelector("[data-find-row]")`), "Count stock");
    await app.evaluate("history.back(), true");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-find-row]")`), "Items");
    await sleep(300);
    assert.deepEqual([(await seen(app)).rows, (await seen(app)).scrolled], [5, 0]);

    await app.evaluate(`(document.querySelector("[data-find-row] input").focus(), true)`);
    await app.type("item 1");
    await waitFor(async () => (await seen(app)).after.join() === "Show more", "found");
    await more(2);
    const found = await seen(app);
    await openItem(12);
    await app.click("^Back$");
    await again(found, "after a search");
    assert.equal(await app.evaluate(`document.querySelector("[data-find-row] input").value`), "item 1");
  });
});
