import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Settings > Preferences > Prices in real Edge: phones (340, 360) as two screens, wide (768, 1024, 1280) as
// one dialog with two panes. Targets 48px or more, text 17px or more (the 13px helper line apart), nothing
// wider than the page, the keyboard path on wide and the device back key on the phone.
const LONG = "Distributors of the northern region"; // close to the 40 characters a name may have
const SEED = `
  const shopId = await openFreshShop();
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await db.priceLevels.bulkAdd([level("base", null, 0, true), level("d", ${JSON.stringify(LONG)}, 1), level("t", "Trade", 2), level("s", "Staff", 3)]);
  // A full disk for new levels, switched on and off by the test.
  const noRoom = () => { throw new Error("no room"); };
  window.__noRoom = (on) => { if (on) db.priceLevels.hook("creating", noRoom); else db.priceLevels.hook("creating").unsubscribe(noRoom); };
  window.__levelCount = () => db.priceLevels.count();`;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.PRICE_SHOTS_DIR;
const LIMIT = "You can have up to 5 price levels.";

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, "base64"));
}

const q = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
const names = (app) => app.evaluate(`[...document.querySelectorAll("[data-price-level-row]")].map((b) => b.textContent.trim())`);
const heading = (app) => app.evaluate(`document.querySelector("main h1")?.textContent ?? ""`);
const active = (app) => app.evaluate(`(() => { const el = document.activeElement; if (!el || el === document.body) return "body";
  const mark = [...el.attributes].map((a) => a.name).find((n) => /^data-price-level-(row|add|input|suggestion|save|archive)$/.test(n));
  if (mark === "data-price-level-row" || mark === "data-price-level-suggestion") return mark.slice("data-price-level-".length) + " " + el.textContent.trim();
  if (mark) return mark.slice("data-price-level-".length);
  return el.parentElement?.hasAttribute("data-prices-row") ? "prices row" : el.getAttribute("aria-label") || el.tagName; })()`);

async function tap(app, selector) {
  await waitFor(() => app.evaluate(`(() => { const el = ${q(selector)}; if (!el || el.disabled) return false; el.click(); return true; })()`), selector);
  await sleep(200);
}
async function tapName(app, name) {
  await waitFor(() => app.evaluate(`(() => { const el = [...document.querySelectorAll("[data-price-level-row]")].find((b) => b.textContent.trim() === ${JSON.stringify(name)}); if (!el) return false; el.click(); return true; })()`), `the row ${name}`);
  await sleep(200);
}
async function typeName(app, text) {
  await waitFor(() => app.evaluate(`(() => { const el = ${q("[data-price-level-input]")}; if (!el || el.readOnly) return false; el.focus(); el.select(); return true; })()`), "the Name field");
  await app.type(text);
}
const listed = (app, expected) => waitFor(async () => JSON.stringify(await names(app)) === JSON.stringify(expected), `the list ${expected.join(", ")}`);

// Every visible target and text of `scope`, and the page's width.
async function checkSizes(app, scope, width, label) {
  const found = await app.evaluate(`(() => {
    const scope = ${q(scope)};
    const shown = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
    const small = [...scope.querySelectorAll("button, input")].filter(shown)
      .filter((el) => el.getBoundingClientRect().height < 47.5).map((el) => (el.getAttribute("aria-label") || el.textContent || el.tagName) + " " + el.getBoundingClientRect().height);
    const outside = [...scope.querySelectorAll("button, input, p, h1, h2")].filter(shown)
      .filter((el) => { const r = el.getBoundingClientRect(); return r.left < -0.5 || r.right > innerWidth + 0.5; }).map((el) => el.textContent.trim().slice(0, 30));
    const texts = [];
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!node.textContent.trim() || !shown(el)) continue;
      texts.push({ text: node.textContent.trim().slice(0, 30), size: parseFloat(getComputedStyle(el).fontSize), helper: Boolean(el.closest("[data-price-levels-limit], [data-price-level-base-line]")) });
    }
    for (const input of scope.querySelectorAll("input")) texts.push({ text: "input", size: parseFloat(getComputedStyle(input).fontSize), helper: false });
    return { small, outside, texts, scrollWidth: document.documentElement.scrollWidth };
  })()`);
  assert.deepEqual(found.small, [], `${label}: targets 48px or more`);
  assert.deepEqual(found.outside, [], `${label}: nothing outside the page`);
  assert.ok(found.scrollWidth <= width, `${label}: no sideways scroll (${found.scrollWidth})`);
  for (const { text, size, helper } of found.texts) assert.ok(helper ? size === 13 : size >= 17, `${label}: ${text} is ${size}px`);
}

// The Prices row on Settings: the last row of Preferences, 56px or more, as wide as its card.
async function checkRow(app, width, label) {
  const row = await waitFor(() => app.evaluate(`(() => { const row = ${q("[data-prices-row]")}; if (!row) return null; row.scrollIntoView({ block: "center" });
    const b = row.querySelector("button"); const r = b.getBoundingClientRect(); const last = row.parentElement.lastElementChild === row;
    const name = b.querySelector("[data-row-name]"), hint = b.querySelector("[data-row-hint]"), a = b.querySelector("[data-row-arrow]").getBoundingClientRect(), h = hint.getBoundingClientRect();
    return { height: r.height, left: r.left, right: r.right, last, text: name.textContent, size: parseFloat(getComputedStyle(name).fontSize), hint: hint.textContent, hintSize: getComputedStyle(hint).fontSize,
      under: h.top >= name.getBoundingClientRect().bottom - 0.5, before: h.right <= a.left + 0.5, off: Math.abs((a.top + a.bottom) / 2 - (r.top + r.bottom) / 2), arrowRight: r.right - a.right,
      scrollWidth: document.documentElement.scrollWidth }; })()`), `${label}: the Prices row`);
  assert.equal(row.text, "Prices", label);
  assert.deepEqual([row.hint, row.hintSize, row.under, row.before], ["Sell at retail, wholesale or other prices.", "13px", true, true], `${label}: ${JSON.stringify(row)}`);
  assert.ok(row.off <= 1.5 && row.arrowRight <= 20, `${label}: the chevron at the right, centred (${JSON.stringify(row)})`);
  assert.ok(row.last, `${label}: the last row`);
  assert.ok(row.height >= 56, `${label}: ${row.height}px`);
  assert.ok(row.size >= 17, label);
  assert.ok(row.left >= 0 && row.right <= width && row.scrollWidth <= width, `${label}: nothing overflows`);
}

// The base level: the Name box greyed and fixed, its line right under it, no actions; a real press on the box
// leaves it without the focus, so without a ring.
async function baseBox(app, width, scope) {
  const at = await app.evaluate(`(() => { const input = ${q("[data-price-level-input]")}; input.scrollIntoView({ block: "center" });
    const r = input.getBoundingClientRect(), line = ${q("[data-price-level-base-line]")}, style = getComputedStyle(input);
    return { value: input.value, fixed: input.readOnly, height: r.height, width: r.width, x: r.left + r.width / 2, y: r.top + r.height / 2,
      form: ${q("[data-price-level-form]")}.getBoundingClientRect().width, fill: style.backgroundColor, color: style.color,
      line: line.textContent, gap: line.getBoundingClientRect().top - r.bottom, size: getComputedStyle(line).fontSize,
      buttons: document.querySelectorAll("[data-price-level-form] button").length }; })()`);
  const told = `${width}: ${JSON.stringify(at)}`;
  assert.deepEqual([at.value, at.fixed, at.buttons, at.line, at.size], ["Retail", true, 0, "This is the default price level. It cannot be changed.", "13px"], told);
  assert.ok(Math.abs(at.height - 56) < 1 && Math.abs(at.width - at.form) < 1, told);
  assert.ok(at.gap >= 0 && at.gap <= 8, told);
  for (const type of ["mousePressed", "mouseReleased"]) await app.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
  await sleep(150);
  assert.equal(await app.evaluate(`document.activeElement === ${q("[data-price-level-input]")}`), false, `${width}: no focus on a tap`);
  await checkSizes(app, scope, width, `${width}: the base level`);
  await shot(app, `${width}-base-level`);
}

// Wide: the actions row of the right pane (PL-7 F3). words: its buttons, left to right.
async function actionsRow(app, width, words) {
  const found = await app.evaluate(`(() => { const row = ${q("[data-price-level-actions]")}, at = row.getBoundingClientRect(), form = ${q("[data-price-level-form]")}.getBoundingClientRect();
    return { divider: getComputedStyle(row).borderTopWidth, atBottom: form.bottom - at.bottom, gap: at.top - row.previousElementSibling.getBoundingClientRect().bottom, left: at.left, right: at.right, buttons: [...row.querySelectorAll("button")].map((b) => { const r = b.getBoundingClientRect();
      return { word: b.textContent.trim(), left: r.left, right: r.right, top: r.top, width: r.width, height: r.height, border: getComputedStyle(b).borderTopWidth, whole: b.scrollWidth <= b.clientWidth }; }) }; })()`);
  const told = `${width}: ${JSON.stringify(found)}`;
  assert.deepEqual(found.buttons.map((b) => b.word), words, told);
  // Right under the fields, with the pane's normal gap, not at the foot of the dialog.
  assert.ok(found.divider === "1px" && Math.abs(found.atBottom) < 2 && Math.abs(found.gap - 8) < 1, told);
  for (const b of found.buttons) assert.ok(b.width >= 159.5 && b.width <= 240.5 && b.height >= 47.5 && b.height <= 56.5 && b.whole, told);
  assert.ok(Math.abs(found.buttons.at(-1).right - found.right) < 2, told);
  if (words.length === 2) {
    const [archive, save] = found.buttons;
    assert.ok(Math.abs(archive.left - found.left) < 2 && archive.border === "2px", told);
    assert.ok(Math.abs(archive.height - save.height) < 1 && Math.abs(archive.top - save.top) < 1 && archive.right < save.left, told);
  }
}

// The suggestions of a new level: under Name and before Save, 48px high. One fills the field, which keeps
// (on the phone) or takes back (from the keyboard) the focus, and nothing is made. Phone: a real press.
async function checkSuggestions(app, width) {
  const drawn = await app.evaluate(`(() => { const box = (s) => document.querySelector(s).getBoundingClientRect();
    const input = box("[data-price-level-input]"), save = box("[data-price-level-save]");
    return [...document.querySelectorAll("[data-price-level-suggestion]")].map((b) => { const r = b.getBoundingClientRect();
      return { word: b.textContent.trim(), height: r.height, width: r.width, x: r.left + r.width / 2, between: r.top >= input.bottom && r.bottom <= save.top, size: parseFloat(getComputedStyle(b).fontSize) }; }); })()`);
  assert.deepEqual(drawn.map((b) => b.word), ["Wholesale", "Distributor"], `${width}: the suggestions`);
  for (const b of drawn) {
    assert.ok(b.height >= 47.5 && b.height <= 48.5, `${width}: ${b.word} is ${b.height}px high`);
    assert.ok(b.size >= 17, `${width}: ${b.word} is ${b.size}px`);
    assert.ok(b.between, `${width}: ${b.word} between Name and Save`);
    // Wide they are the choice pills of the customer form, as wide as their word, in one row under Name.
    if (width >= 768) assert.ok(b.width >= 47.5 && b.width <= 240.5, `${width}: ${b.word} is ${b.width}px wide`);
  }
  const held = await app.evaluate("window.__levelCount()");
  const field = () => app.evaluate(`((el) => ({ value: el.value, focused: el === document.activeElement }))(${q("[data-price-level-input]")})`);
  await app.evaluate(`${q("[data-price-level-input]")}.focus(), true`);
  if (width >= 768) {
    for (const next of ["suggestion Wholesale", "suggestion Distributor", "save"]) {
      await press.tab(app);
      assert.equal(await active(app), next, `${width}: the Tab order of a new level`);
    }
    await app.evaluate(`${q("[data-price-level-input]")}.focus(), true`);
    await press.tab(app);
    await press.tab(app);
    await press.enter(app);
    assert.deepEqual(await field(), { value: "Distributor", focused: true }, `${width}: Enter fills Name`);
  } else {
    const y = await app.evaluate(`(() => { const el = document.querySelector("[data-price-level-suggestion]"); el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return r.top + r.height / 2; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await app.send("Input.dispatchMouseEvent", { type, x: drawn[0].x, y, button: "left", clickCount: 1 });
    await sleep(200);
    assert.deepEqual(await field(), { value: "Wholesale", focused: true }, `${width}: a press fills Name`);
  }
  assert.equal(await app.evaluate("window.__levelCount()"), held, `${width}: nothing is made before Save`);
}

// Add, rename, the limit and Archive: the same taps on the phone and in the dialog.
async function walkThrough(app, width, scope, { back }) {
  await listed(app, ["Retail", LONG, "Trade", "Staff"]);
  await checkSizes(app, scope, width, `${width}: the list`);
  const cut = await app.evaluate(`(() => { const el = [...document.querySelectorAll("[data-price-level-row] span")].find((s) => s.textContent === ${JSON.stringify(LONG)}); return { overflow: getComputedStyle(el).textOverflow, lines: el.getClientRects().length, height: el.getBoundingClientRect().height }; })()`);
  assert.equal(cut.overflow, "ellipsis", `${width}: a long name is cut`);
  assert.ok(cut.height < 40, `${width}: on one line (${cut.height}px)`);

  await tap(app, "[data-price-level-add]");
  await waitFor(() => app.evaluate(`document.activeElement === ${q("[data-price-level-input]")}`), `${width}: the empty Name has the focus`);
  await checkSizes(app, scope, width, `${width}: a new level`);
  // The two lines under Name: an empty Name, then a save that fails.
  const line = (text) => waitFor(() => app.evaluate(`document.querySelector("[data-price-level-form] [role=alert]")?.textContent === ${JSON.stringify(text)}`), `${width}: ${text}`);
  await tap(app, "[data-price-level-save]");
  await line("Enter a name.");
  await checkSizes(app, scope, width, `${width}: an empty Name`);
  if (width === 340 || width === 1280) await checkSuggestions(app, width);
  await typeName(app, "Wholesale");
  await app.evaluate(`window.__noRoom(true), true`);
  await tap(app, "[data-price-level-save]");
  await line("The price level could not be saved. Try again.");
  await checkSizes(app, scope, width, `${width}: a failed save`);
  await shot(app, `${width}-save-failed`);
  await app.evaluate(`window.__noRoom(false), true`);
  await tap(app, "[data-price-level-save]");
  await listed(app, ["Retail", LONG, "Trade", "Staff", "Wholesale"]);

  // Five levels: Add stays, disabled, with its reason right under it.
  const limit = await app.evaluate(`(() => { const add = ${q("[data-price-level-add]")}; const line = ${q("[data-price-levels-limit]")};
    return { disabled: add.disabled, text: line.textContent, gap: line.getBoundingClientRect().top - add.getBoundingClientRect().bottom }; })()`);
  assert.equal(limit.disabled, true, `${width}: Add at the limit`);
  assert.equal(limit.text, LIMIT);
  assert.ok(limit.gap >= 0 && limit.gap <= 8, `${width}: the reason under the button (${limit.gap}px)`);
  await checkSizes(app, scope, width, `${width}: at the limit`);
  await shot(app, `${width}-list-at-limit`);

  await tapName(app, "Wholesale");
  await typeName(app, "Bulk");
  await tap(app, "[data-price-level-save]");
  await listed(app, ["Retail", LONG, "Trade", "Staff", "Bulk"]);

  await tapName(app, "Bulk");
  await waitFor(() => app.evaluate(`!!${q("[data-price-level-archive]")}`), `${width}: Archive`);
  await checkSizes(app, scope, width, `${width}: a level`);
  await shot(app, `${width}-level`);
  await tap(app, "[data-price-level-archive]");
  await listed(app, ["Retail", LONG, "Trade", "Staff"]);
  assert.equal(await app.evaluate(`${q("[data-price-level-add]")}.disabled`), false, `${width}: Add works again`);
  if (back) await back();
}

test("phone 340 and 360: the row, the list, add, rename, archive, and the device back key", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: { s: SEED } }, async (app) => {
    for (const width of [340, 360]) {
      await app.open("s", width, 780);
      await app.menuRow("Settings");
      await checkRow(app, width, `${width}`);
      await shot(app, `${width}-settings`);
      await tap(app, "[data-prices-row] button");
      await waitFor(async () => await heading(app) === "Price levels", `${width}: the list screen`);
      assert.ok(await app.evaluate(`!!document.querySelector("main section[aria-label=Prices]")`), "its accessible name");
      await walkThrough(app, width, "main", {});

      await tapName(app, "Retail");
      await waitFor(async () => await heading(app) === "Retail", `${width}: the base level screen`);
      await baseBox(app, width, "main");
      await app.click("^Back$");
      await waitFor(async () => await heading(app) === "Price levels", `${width}: Back from the base level`);

      // The device back key: one press is the on-screen Back, from a level and from the list.
      for (const press of ["device", "screen"]) {
        const goBack = () => (press === "device" ? app.evaluate("history.back(), true") : app.click("^Back$"));
        await tapName(app, "Trade");
        await waitFor(async () => await heading(app) === "Trade", `${width}: the level screen`);
        await typeName(app, "Half typed");
        await goBack();
        await waitFor(async () => await heading(app) === "Price levels", `${width}: ${press} Back to the list`);
        assert.equal(await app.evaluate(`!!document.querySelector("[role=dialog]")`), false, "no question");
        await listed(app, ["Retail", LONG, "Trade", "Staff"]);
        await goBack();
        await waitFor(async () => await heading(app) === "Settings", `${width}: ${press} Back to Settings`);
        if (press === "device") {
          await tap(app, "[data-prices-row] button");
          await listed(app, ["Retail", LONG, "Trade", "Staff"]);
        }
      }
    }
  });
});

async function key(app, name, code, text) {
  await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: name, code: name, windowsVirtualKeyCode: code, ...(text && { text }) });
  await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: name, code: name, windowsVirtualKeyCode: code });
  await sleep(120);
}
const press = {
  tab: (app) => key(app, "Tab", 9),
  enter: (app) => key(app, "Enter", 13, "\r"),
  escape: (app) => key(app, "Escape", 27)
};

// A shop with these levels after Retail, for the height of the wide dialog.
const shopWith = (...names) => `
  const shopId = await openFreshShop();
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await db.priceLevels.bulkAdd([level("base", null, 0, true), ${names.map((name, index) => `level("l${index}", ${JSON.stringify(name)}, ${index + 1})`).join(", ")}]);`;
const SHOPS = { two: shopWith("Trade"), three: shopWith("Wholesale", "Trade"), five: shopWith("Wholesale", LONG, "Trade", "Staff") };

// The dialog, and the space between each column and its bottom padding.
const drawnDialog = (app) => app.evaluate(`(() => {
  const dialog = ${q("[data-wide-dialog]")}, at = dialog.getBoundingClientRect(), style = getComputedStyle(dialog), box = (s) => dialog.querySelector(s).getBoundingClientRect();
  const inner = at.bottom - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom);
  return { height: at.height, padding: parseFloat(style.paddingBottom), left: inner - box("[data-price-levels]").bottom, right: inner - box("[data-price-level-form]").bottom,
    list: box("[data-price-levels] ul").width, add: box("[data-price-level-add]").width, whole: dialog.scrollHeight <= dialog.clientHeight,
    scrolls: [...dialog.querySelectorAll("[data-price-levels-panes] > div")].map((pane) => pane.scrollHeight > pane.clientHeight) };
})()`);

test("wide 768, 1024 and 1280: the dialog is as high as its content and the same for every level (2, 3 and 5 levels)", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SHOPS }, async (app) => {
    for (const width of [768, 1024, 1280]) {
      for (const [shop, second] of [["two", "Trade"], ["three", "Wholesale"], ["five", "Wholesale"]]) {
        const label = `${width}, ${shop} levels`;
        const open = async (height) => {
          await app.open(shop, width, height);
          await app.click("^Settings$");
          await tap(app, "[data-prices-row] button");
          await waitFor(() => app.evaluate(`!!document.querySelector("[data-wide-dialog] [data-price-level-row]")`), `${label}: the dialog`);
        };
        await open(800);
        const states = { Retail: await drawnDialog(app) };
        await shot(app, `${width}-${shop}-retail`);
        await tapName(app, second);
        states[second] = await drawnDialog(app);
        await shot(app, `${width}-${shop}-level`);
        // An existing name is refused: one error line in the pane.
        await typeName(app, "Retail");
        await tap(app, "[data-price-level-save]");
        states["a name taken"] = await drawnDialog(app);
        if (shop !== "five") {
          await tap(app, "[data-price-level-add]");
          states["a new level"] = await drawnDialog(app);
          await shot(app, `${width}-${shop}-new`);
          // The tallest right pane: suggestions, an error line, the actions row. It fills the height kept for it.
          await tap(app, "[data-price-level-save]");
          states["a new level with an error"] = await drawnDialog(app);
          assert.ok(shop !== "three" || states["a new level with an error"].right <= states.Retail.padding, `${label}: ${JSON.stringify(states)}`);
          await shot(app, `${width}-${shop}-new-error`);
        }
        const told = `${label}: ${JSON.stringify(states)}`;
        for (const state of Object.values(states)) {
          assert.equal(state.height, states.Retail.height, told);
          assert.ok(state.whole && !state.scrolls.some(Boolean), told);
          assert.ok(Math.abs(state.list - state.add) < 0.5, told);
          // Under the taller column there is no more than the dialog's own padding. Two levels are lower than the new
          // level's form, whose height is kept.
          if (shop !== "two") assert.ok(Math.min(state.left, state.right) <= state.padding, told);
        }
        // Only the screen limits the height: then the panes scroll inside, not the dialog.
        if (shop === "five") {
          await open(420);
          const low = await drawnDialog(app);
          assert.ok(low.whole && low.scrolls[0] && low.height <= 388.5, `${label}, 420 high: ${JSON.stringify(low)}`);
        }
      }
    }
  });
});

test("wide 768, 1024 and 1280: two panes in one dialog, and the keyboard path", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: { s: SEED } }, async (app) => {
    for (const width of [768, 1024, 1280]) {
      await app.open("s", width, 800);
      await app.click("^Settings$");
      await checkRow(app, width, `${width}`);
      const openFromKeyboard = async () => {
        await app.evaluate(`${q("[data-prices-row] button")}.focus(), true`);
        await press.enter(app);
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-wide-dialog] [data-price-level-row]")`), `${width}: the dialog`);
      };
      await openFromKeyboard();
      const panes = await app.evaluate(`(() => { const dialog = ${q("[data-wide-dialog]")}; const list = ${q("[data-price-levels]")}.getBoundingClientRect(); const form = ${q("[data-price-level-form]")}.getBoundingClientRect();
        return { label: dialog.getAttribute("aria-label"), title: dialog.querySelector("h2").textContent, width: dialog.getBoundingClientRect().width, listRight: list.right, formLeft: form.left, sameTop: Math.abs(list.top - form.top), inside: dialog.scrollWidth <= dialog.clientWidth,
          back: [...dialog.querySelectorAll("button")].some((b) => b.getAttribute("aria-label") === "Back"), selected: dialog.querySelector("[aria-current=true]").textContent.trim() }; })()`);
      assert.equal(panes.label, "Prices");
      assert.equal(panes.title, "Price levels");
      assert.ok(panes.width > 520 && panes.width <= width - 32, `${width}: a large dialog (${panes.width}px)`);
      assert.ok(panes.formLeft > panes.listRight && panes.sameTop < 2, `${width}: side by side`);
      assert.ok(panes.inside, `${width}: nothing wider than the dialog`);
      assert.equal(panes.back, false, "an X, no Back");
      assert.equal(panes.selected, "Retail", "the first level is selected");

      // Tab: the list, then the level. Enter on a row selects it.
      assert.equal(await active(app), "Close");
      await press.tab(app);
      assert.equal(await active(app), "row Retail");
      const ring = await app.evaluate(`((s) => s.outlineStyle + " " + s.outlineWidth + " " + s.outlineOffset)(getComputedStyle(document.activeElement))`);
      assert.equal(ring, "solid 3px -3px", `${width}: the focus ring is inside the row, so the card does not cut it`);
      await press.tab(app);
      await press.tab(app);
      assert.equal(await active(app), "row Trade");
      await press.enter(app);
      await waitFor(() => app.evaluate(`${q("[data-price-level-input]")}.value === "Trade"`), `${width}: Enter selects`);
      assert.equal(await active(app), "row Trade");
      for (const next of ["row Staff", "add", "input", "archive", "save", "Close"]) {
        await press.tab(app);
        assert.equal(await active(app), next, `${width}: the Tab order`);
      }
      const buttons = await app.evaluate(`[...document.querySelectorAll("[data-price-level-save], [data-price-level-archive]")].map((b) => b.getBoundingClientRect().width)`);
      for (const size of buttons) assert.ok(size >= 160 && size <= 240.5, `${width}: a button of ${size}px`);
      // Add price level is exactly as wide as the list above it.
      const listed_ = await app.evaluate(`[${q("[data-price-levels] ul")}.getBoundingClientRect().width, ${q("[data-price-level-add]")}.getBoundingClientRect().width]`);
      assert.ok(Math.abs(listed_[0] - listed_[1]) < 0.5, `${width}: the list and Add ${listed_}`);
      const right = await app.evaluate(`Math.abs(${q("[data-price-level-save]")}.getBoundingClientRect().right - ${q("[data-price-level-form]")}.getBoundingClientRect().right)`);
      assert.ok(right < 2, `${width}: Save at the right`);
      // One actions row under a divider: Archive at the left edge, Save at the right, the same height.
      await actionsRow(app, width, ["Archive", "Save"]);
      // The dialog keeps its size whichever level is chosen; the base level is a fixed box with no actions.
      const height = () => app.evaluate(`${q("[data-wide-dialog]")}.getBoundingClientRect().height`);
      const held = await height();
      await shot(app, `${width}-dialog-existing`);
      await tapName(app, "Retail");
      assert.equal(await app.evaluate(`!!${q("[data-price-level-actions]")}`), false, `${width}: no actions for the base level`);
      await baseBox(app, width, "[data-wide-dialog]");
      assert.equal(await height(), held, `${width}: the base level, the same height`);
      await tap(app, "[data-price-level-add]");
      await actionsRow(app, width, ["Save"]);
      assert.equal(await height(), held, `${width}: a new level, the same height`);
      await shot(app, `${width}-dialog-new`);
      await tapName(app, "Trade");

      // Escape drops a typed name, with no question, and the focus returns to the Prices row.
      await typeName(app, "Half typed");
      await press.escape(app);
      await waitFor(() => app.evaluate(`!document.querySelector("[data-wide-dialog]")`), `${width}: Escape closes`);
      await waitFor(async () => await active(app) === "prices row", `${width}: the focus returns`);

      await openFromKeyboard();
      await tapName(app, "Trade");
      assert.equal(await app.evaluate(`${q("[data-price-level-input]")}.value`), "Trade");
      await tapName(app, "Retail");
      await walkThrough(app, width, "[data-wide-dialog]", {});
      // Archive took the form away: the focus is still in the dialog.
      await waitFor(async () => await active(app) === "row Retail", `${width}: the focus stays in the dialog`);
      await press.escape(app);
      await waitFor(() => app.evaluate(`!document.querySelector("[data-wide-dialog]")`), `${width}: closed`);
    }
  });
});
