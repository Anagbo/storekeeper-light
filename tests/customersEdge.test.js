import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// SLOW tier. Customers in real Edge (phone 340, wide 768, 1024 and 1280): the Menu row, the list with a 40-character
// name, two tags and a large amount, the search, the form with 0, 1 and 2 levels, the Sell sheet's two buttons, the
// keyboard and the focus on wide, one Back per screen on the phone, and nothing wider than the page.
const LONG = "Kwabena Asamoah-Boateng Of Adum Market R";
const SHOP = `
  const shopId = await openFreshShop();
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await db.priceLevels.bulkAdd([level("base", null, 0, true), level("w", "Wholesale", 1), level("d", "Distributor", 2)]);
  await createProduct({ name: "Milo 400g", price: "12", cost: "9" });`;
const SEEDS = {
  customers: `${SHOP}
  await recordCreditSale({ amountPesewas: 123456700, name: ${JSON.stringify(LONG)}, customerPriceLevelId: "w" });
  const [long] = await db.customers.toArray();
  await db.customers.update(long.id, { allowedPriceLevelIds: ["w", "d"] });
  for (const name of ["Ama", "Kofi"]) await db.customers.add({ id: "c-" + name, name, nameLower: name.toLowerCase(), phone: "", ghanaCardNumber: "", totalDebtPesewas: 0, createdAt: 1, updatedAt: 1, shopId });`,
  nobody: SHOP
};
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.PRICE_SHOTS_DIR;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/customers-${name}.png`, Buffer.from(data, "base64"));
}

const q = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
const there = (app, selector, label) => waitFor(() => app.evaluate(`!!${q(selector)}`), label);
const gone = (app, selector, label) => waitFor(() => app.evaluate(`!${q(selector)}`), label);
const says = (app, selector, expected, label) => waitFor(async () => (await app.evaluate(`${q(selector)}?.textContent.trim()`)) === expected, `${label}: ${expected}`);
// A tap as a person's: the control takes the focus, then the click.
async function tap(app, selector) {
  await waitFor(() => app.evaluate(`(() => { const el = ${q(selector)}; if (!el || el.disabled) return false; el.focus(); el.click(); return true; })()`), selector);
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
async function back(app) {
  await app.evaluate("history.back()");
  await sleep(300);
}
const focusedIs = (app, selector, label) => waitFor(() => app.evaluate(`document.activeElement === ${q(selector)}`), `${label}: the focus`);
const typing = (app) => app.evaluate(`["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)`);
const row = (name) => `[data-customer-row="c-${name}"]`;
const paneTitle = (app, name, label) => says(app, "#customer-pane-title", `Contact details for ${name}`, label);
const current = (app) => app.evaluate(`[...document.querySelectorAll('[data-customer-row][aria-current="true"] [data-customer-name]')].map((n) => n.textContent)`);

// Nothing wider than the page, and every button and field of `scope` 48px tall or more and inside it.
async function fits(app, width, label, scope = "main") {
  const found = await app.evaluate(`(() => {
    const scope = ${q(scope)};
    const shown = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden" && !el.closest(".sr-only, [inert]");
    const bad = [...scope.querySelectorAll("button, input:not([type=hidden])")].filter(shown)
      // A field's target is its label's whole box (the search field: a 56px label around the input).
      .map((el) => ({ name: (el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 40), box: (el.tagName === "INPUT" ? el.closest("label") ?? el : el).getBoundingClientRect() }))
      .filter(({ box }) => box.height < 47.5 || box.left < -0.5 || box.right > innerWidth + 0.5)
      .map(({ name, box }) => name + " " + Math.round(box.height) + " " + Math.round(box.right));
    return { sideways: document.documentElement.scrollWidth, bad };
  })()`);
  assert.ok(found.sideways <= width, `${label}: no sideways scroll (${found.sideways})`);
  assert.deepEqual(found.bad, [], `${label}: targets`);
}

// The long name's row: one line cut with an ellipsis, both tags, the whole amount, inside the list.
async function longRow(app, label) {
  const found = await app.evaluate(`(() => {
    const el = [...document.querySelectorAll("[data-customer-row]")].find((b) => b.textContent.includes("Kwabena"));
    const name = el.querySelector("[data-customer-name]"), owes = el.querySelector("[data-customer-owes]"), box = el.getBoundingClientRect();
    return { name: name.textContent, cut: getComputedStyle(name).textOverflow, tags: [...el.querySelectorAll("[data-price-level-tag]")].map((n) => n.textContent.trim()),
      owes: owes.textContent, amountInside: owes.getBoundingClientRect().right <= box.right && owes.scrollWidth <= owes.clientWidth };
  })()`);
  assert.deepEqual(found, { name: LONG, cut: "ellipsis", tags: ["Wholesale", "Distributor"], owes: "₵1,234,567.00", amountInside: true }, label);
}

// The form's two actions for the customer who owes, under `scope`: their boxes, in DOM order, and the form's.
const actions = (app, scope) => app.evaluate(`(() => {
  const form = document.querySelector(${JSON.stringify(`${scope} [data-customer-form]`)}), details = form.querySelector("[data-see-details]"), save = form.querySelector("button[type=submit]");
  const row = form.querySelector("[data-customer-actions]");
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const words = details?.querySelector("span");
  return { form: box(form), save: box(save), details: details && { ...box(details), name: details.textContent, cut: words.scrollWidth > words.clientWidth, ellipsis: getComputedStyle(words).textOverflow },
    detailsFirst: details ? Boolean(details.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING) : null,
    divider: row ? getComputedStyle(row).borderTopWidth : null };
})()`);
const openLong = (app) => tap(app, "[data-customer-row]:not([data-customer-row^='c-'])");

// Wide: one row under a thin divider, See details at the left and Save contact at the right.
async function wideActions(app, width) {
  const scope = "[data-customer-detail]";
  const alone = await actions(app, scope);
  assert.equal(alone.details, null, `${width}: Ama owes nothing`);
  assert.ok(Math.abs(alone.save.right - alone.form.right) <= 1 && alone.save.width <= 240.5 && alone.divider === "1px", `${width}: Save alone, at the right ${JSON.stringify(alone)}`);
  const widths = await app.evaluate(`[document.querySelector("[data-new-customer]"), document.querySelector("[data-customer-list] ul"), document.querySelector("[data-customer-list] label")].map((el) => el.getBoundingClientRect().width)`);
  assert.ok(widths.every((found) => Math.abs(found - widths[0]) <= 0.5), `${width}: New person as wide as the list ${widths}`);

  await openLong(app);
  await paneTitle(app, LONG, `${width}: the long name`);
  const found = await actions(app, scope);
  const told = `${width}: ${JSON.stringify(found)}`;
  const { details, save, form } = found;
  assert.ok(Math.abs(details.top - save.top) <= 0.5 && Math.abs(details.height - save.height) <= 0.5 && details.height >= 47.5, `one row, one height; ${told}`);
  assert.ok(Math.abs(details.left - form.left) <= 1 && Math.abs(save.right - form.right) <= 1 && details.right <= save.left - 7.5, `left and right; ${told}`);
  for (const button of [details, save]) assert.ok(button.width >= 159.5 && button.width <= 240.5, told);
  assert.deepEqual([details.name, details.cut, details.ellipsis, found.detailsFirst], [`See ${LONG}’s details`, true, "ellipsis", true], told);
  await app.evaluate(`${q("[data-see-details]")}.focus()`);
  await tab(app);
  await focusedIs(app, `${scope} button[type="submit"]`, `${width}: Tab goes from details to Save`);
  await fits(app, width, `${width}: the long name's form`);
  await shot(app, `${width}-actions`);
}

// The levels of the open form: none ticked, one, then two, each fitting.
async function ticks(app, width, scope, label) {
  const pressed = () => app.evaluate(`[...${q(scope)}.querySelectorAll("[data-price-level-choice]")].map((b) => b.getAttribute("aria-pressed"))`);
  await there(app, `${scope} [data-price-level-choice]`, `${label}: the levels`);
  assert.deepEqual(await pressed(), ["false", "false"], `${label}: none ticked`);
  await fits(app, width, `${label}: no level`, scope);
  await tap(app, `${scope} [data-price-level-choice="w"]`);
  assert.deepEqual(await pressed(), ["true", "false"], `${label}: one`);
  await fits(app, width, `${label}: one level`, scope);
  await tap(app, `${scope} [data-price-level-choice="d"]`);
  assert.deepEqual(await pressed(), ["true", "true"], `${label}: two`);
  await fits(app, width, `${label}: two levels`, scope);
}

// The sheet of the Sell customer tile with the long name chosen: its two buttons.
async function sellSheet(app, width) {
  await app.tab("Sell");
  await tap(app, "[data-item-tile]");
  await tap(app, "[data-customer-tile]");
  // Wide: the sheet is a dialog, which carries its own mark.
  const sheet = width < 768 ? "[data-customer-sheet]" : "[data-wide-dialog]";
  await waitFor(() => app.evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(`${sheet} [data-person-name]`)})].find((n) => n.textContent === ${JSON.stringify(LONG)});
    if (!el) return false; el.closest("button").click(); return true; })()`), `${width}: the long name in the picker`);
  await gone(app, sheet, `${width}: chosen`);
  await tap(app, "[data-customer-tile]");
  await there(app, "[data-edit-sale-customer]", `${width}: Edit contact`);
  const [edit, remove] = await app.evaluate(`["[data-edit-sale-customer]", "[data-remove-customer]"].map((s) => { const el = document.querySelector(s), r = el.getBoundingClientRect();
    return { width: r.width, height: r.height, top: r.top, left: r.left, whole: el.scrollWidth <= el.clientWidth }; })`);
  const told = `${width}: ${JSON.stringify([edit, remove])}`;
  assert.ok(edit.height >= 47.5 && remove.height >= 47.5 && edit.whole && remove.whole, told);
  assert.ok(Math.abs(edit.top - remove.top) <= 1 && edit.left < remove.left, told);
  if (width < 768) assert.ok(Math.abs(edit.width - remove.width) <= 1, told);
  else for (const button of [edit, remove]) assert.ok(button.width >= 159.5 && button.width <= 240.5, told);
  await fits(app, width, `${width}: the Sell sheet`, sheet);
  await shot(app, `${width}-sell-sheet`);
}

test("phone 340: Menu row, list, search, form, one Back per screen, the Sell sheet's buttons", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    const width = 340;
    await app.open("customers", width, 740);
    await there(app, "[data-account-button]", "the app");
    await app.openMenu();
    const menu = await app.evaluate(`(() => { const el = ${q('[data-account-row="Customers"]')}, line = el.querySelector("[data-account-detail]");
      return { words: line.textContent, height: el.getBoundingClientRect().height, whole: el.scrollWidth <= el.clientWidth, size: getComputedStyle(line).fontSize,
        same: getComputedStyle(line).fontSize === getComputedStyle(${q('[data-account-row="MoreDetails"] [data-account-detail]')}).fontSize }; })()`);
    assert.deepEqual([menu.words, menu.whole, menu.same, menu.height >= 56], ["People you sell to", true, true, true], JSON.stringify(menu));
    await fits(app, width, "340: the Menu", "[data-account-sheet]");
    await shot(app, "340-menu");
    await tap(app, '[data-account-row="Customers"]');

    await there(app, "[data-customer-row]", "the list");
    await sleep(300);
    assert.equal(await app.evaluate(`!!${q("[data-customer-form]")}`), false, "340: no sheet opens by itself");
    await longRow(app, "340: the long name");
    await fits(app, width, "340: the list");
    await shot(app, "340-list");

    await tap(app, 'main input[aria-label="Search by name or phone"]');
    await app.type("kwa");
    await waitFor(async () => (await app.evaluate(`document.querySelectorAll("[data-customer-row]").length`)) === 1, "340: the search");
    await app.evaluate(`document.activeElement.blur()`);

    await app.open("customers", width, 740);
    await app.menuRow("Customers");
    // The phone sheet: Save contact full width, then See details full width under it.
    await openLong(app);
    await there(app, "[data-see-details]", "340: See details");
    const sheet = await actions(app, "body");
    const { details, save, form } = sheet;
    assert.ok(Math.abs(save.width - form.width) <= 1 && Math.abs(details.width - form.width) <= 1 && details.top >= save.bottom && !sheet.detailsFirst && sheet.divider === null, `340: ${JSON.stringify(sheet)}`);
    await app.evaluate(`${q("[data-see-details]")}.scrollIntoView({ block: "end" })`);
    await fits(app, width, "340: the long name's sheet", "[role=dialog]");
    await shot(app, "340-actions");
    await back(app);
    await gone(app, "[data-customer-form]", "340: closed");

    await tap(app, row("Ama"));
    await ticks(app, width, "[data-customer-form]", "340");
    await app.evaluate(`${q("[data-price-level-start]")}.scrollIntoView({ block: "center" })`);
    await shot(app, "340-form-two-levels");
    await back(app);
    await gone(app, "[data-customer-form]", "340: one Back closes the sheet");
    assert.equal(await app.evaluate(`!!${q("[data-new-customer]")}`), true, "340: still Customers");
    await back(app);
    await gone(app, "[data-new-customer]", "340: the next Back leaves");

    await sellSheet(app, width);
    await tap(app, "[data-edit-sale-customer]");
    await there(app, "[data-sale-contact] [data-customer-form]", "340: the form over the sheet");
    await fits(app, width, "340: Edit contact", "[data-sale-contact]");
    await back(app);
    await gone(app, "[data-sale-contact]", "340: Back closes the form");
    assert.equal(await app.evaluate(`!!${q("[data-customer-sheet]")}`), true, "340: the sheet is still there");
    await focusedIs(app, "[data-edit-sale-customer]", "340: back on Edit contact");
  });
});

test("wide 768, 1024 and 1280: the first customer open, the keyboard, a narrower window, the Sell dialog", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const width of [768, 1024, 1280]) {
      await app.open("customers", width, 800);
      await there(app, '[data-side-row="Customers"]', `${width}: the side menu`);
      assert.equal(await app.evaluate(`!!${q('[data-side-row="Customers"] [data-account-detail]')}`), false, `${width}: no line in the side menu`);
      await tap(app, '[data-side-row="Customers"]');
      await paneTitle(app, "Ama", `${width}: the first one`);
      assert.deepEqual(await current(app), ["Ama"], `${width}: selected`);
      assert.equal(await typing(app), false, `${width}: no field takes the focus`);
      await longRow(app, `${width}: the long name`);
      await fits(app, width, `${width}: the screen`);
      await shot(app, `${width}-list`);
      await wideActions(app, width);
      await tap(app, row("Ama"));

      // The keyboard: search, the rows, Enter.
      await app.evaluate(`${q('main input[aria-label="Search by name or phone"]')}.focus()`);
      await tab(app);
      await focusedIs(app, row("Ama"), `${width}: Tab to the first row`);
      await tab(app);
      await focusedIs(app, row("Kofi"), `${width}: then the next`);
      await enter(app);
      await paneTitle(app, "Kofi", `${width}: Enter opens it`);
      await tap(app, "[data-new-customer]");
      await there(app, "[data-wide-dialog] [data-person-name]", `${width}: New person`);
      await escape(app);
      await gone(app, "[data-wide-dialog]", `${width}: Escape`);
      await focusedIs(app, "[data-new-customer]", `${width}: back on New person`);

      await ticks(app, width, "[data-customer-detail]", `${width}`);
      await shot(app, `${width}-form-two-levels`);

      // Narrower than 768px: the list, no sheet. Wide again: the same person.
      await app.send("Emulation.setDeviceMetricsOverride", { width: 500, height: 800, deviceScaleFactor: 2, mobile: true });
      await gone(app, "[data-customer-detail]", `${width}: narrow`);
      await sleep(300);
      assert.equal(await app.evaluate(`!!${q("[data-customer-form]")}`), false, `${width}: no sheet opens by itself`);
      await app.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 2, mobile: true });
      await paneTitle(app, "Kofi", `${width}: wide again`);
      assert.deepEqual(await current(app), ["Kofi"], `${width}: the same one`);

      await sellSheet(app, width);
      await tap(app, "[data-edit-sale-customer]");
      await there(app, "[data-wide-dialog] [data-customer-form]", `${width}: the form over the dialog`);
      await fits(app, width, `${width}: Edit contact`, "[data-wide-dialog]:has([data-customer-form])");
      await escape(app);
      await gone(app, "[data-wide-dialog] [data-customer-form]", `${width}: Escape closes the form`);
      assert.equal(await app.evaluate(`!!${q("[data-wide-dialog] [data-edit-sale-customer]")}`), true, `${width}: the dialog is still there`);
      await focusedIs(app, "[data-edit-sale-customer]", `${width}: back on Edit contact`);
    }
  });
});

test("wide 1024, no customers: the line on the left and the New person form in the pane", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    await app.open("nobody", 1024, 800);
    await tap(app, '[data-side-row="Customers"]');
    await there(app, "[data-customer-detail] [data-person-name]", "the form in the pane");
    await says(app, "[data-customers-empty]", "No customers yet. Add a new person to continue.", "the line");
    assert.equal(await typing(app), false, "no field takes the focus");
    assert.equal(await app.evaluate(`!!${q("[data-wide-dialog]")}`), false);
    await fits(app, 1024, "nobody");
    await shot(app, "1024-nobody");
    await tap(app, "[data-new-customer]");
    await focusedIs(app, "[data-customer-detail] [data-person-name]", "+ New person goes to the name");
    assert.equal(await app.evaluate(`!!${q("[data-wide-dialog]")}`), false, "no second form");
  });
});
