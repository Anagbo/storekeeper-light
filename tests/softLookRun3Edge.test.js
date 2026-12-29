import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import {
  HEAVY_BORDERS, assertDisabledGrey, assertHairline, assertNoHeavyBorders, assertSecondaryTint, assertSelectedLook, insetLine, lookOf, looksOf
} from "./helpers/softLook.js";

// Run 3 of the soft look (rules_global.visual_system points 2, 4, 13, 14 and 15), real Edge at 340 and 360: the
// inline outlines screen by screen. On each screen no element has a dark 2px border at rest (red danger, amber
// warnings and selected controls keep theirs); buttons, chips and tappable rows are the tint, cards and rows the
// 1px #E2E8F0 hairline. The few kept exceptions are named in each test.
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const WIDTHS = [340, 360];
const stock = (count, unit = "piece", low = 5000) => `{ trackStock: true, unit: "${unit}", lowStockAtMilli: ${low}, countedQuantityMilli: ${count} }`;
const SEED = `
  await setPreference("posSetupCompleted", true);
  const bread = await createProduct({ name: "Bread", pricePesewas: 500, stock: ${stock(20000)} });
  await createProduct({ name: "Coffee", pricePesewas: 300, stock: ${stock(3000)} });
  await createProduct({ name: "Sugar", pricePesewas: 104500, stock: ${stock(0)} });
  await createProduct({ name: "Soap", pricePesewas: 400 });
  await recordCashSale({ amountPesewas: 500, saleItems: [{ productId: bread.id, name: "Bread", quantityMilli: 1000, unit: "piece", unitPricePesewas: 500 }] });
  await recordCreditSale({ name: "Amoto", amountPesewas: 2700 });`;
const SEEDS = { shop: SEED, owed: `${SEED}
  await recordCreditSale({ name: "Kwabena Asamoah", phone: "0241234567", amountPesewas: 9000, dueDate: "2026-01-02", now: Date.now() - 86400000 * 30 });
  await recordExpense({ amountPesewas: 12000, paidAmountPesewas: 2000, category: "stock", newSupplier: { name: "Kofi Wholesale" }, paidWith: "cash" });`, momo: `${SEED}
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("momoReceivingNetwork", "MTN");` };

// Kept on purpose (listed in the run 3 report): a switch track (its border is the off/on track), a radio dot and a
// status tag (tags are not controls; their own rule later).
const KEPT = (hit) => hit.data["data-radio-dot"] !== undefined || hit.data["data-status-tag"] !== undefined;
const SWITCH = (hit) => hit.tag === "button" && hit.text === "Customer sends to my number";

// The starter row's tick box keeps its 3px slate border: it is the unticked mark of a checkbox, not an outline.
const TICK_BOX = (hit) => "data-tick-box" in hit.data;
const heavy = (app) => app.evaluate(HEAVY_BORDERS());
const visible = (re) => `!![...document.querySelectorAll("button, h1, h2, label, p")].find((el) => el.offsetParent && ${re}.test(el.textContent.replace(/\\s+/g, " ").trim()))`;

test("group 1, Items: rows, Edit item, Delete item, the starter list, Stock arrived and Count stock have no 2px dark outline at rest; rows and panels are the hairline, chips, rows and keys the tint (340, 360px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      const at = (what) => `${width} ${what}`;
      // 39 Items.
      await app.open("shop", width, 800);
      await app.menuRow("Items", { menu: "^Open menu$|^Menu$" });
      await waitFor(() => app.evaluate(visible("/^Bread/")), "the item rows");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("Items"));
      const rows = await app.evaluate(looksOf("main button:has(> span > strong)"));
      assert.ok(rows.length >= 4, at("the item rows"));
      for (const row of rows) {
        assertHairline(row, at(`Items row ${row.text}`));
        assert.ok(row.height >= 60, at(`Items row keeps 60px (${row.height})`));
      }
      // 40 Edit item, then 42 Delete item.
      await app.click("^Bread");
      await waitFor(() => app.evaluate(visible("/^Delete item$/")), "Edit item");
      assertNoHeavyBorders(await heavy(app), at("Edit item"));
      await app.click("^Delete item$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-delete-item-block]")`), "Delete item");
      assertNoHeavyBorders(await heavy(app), at("Delete item"));
      assertHairline(await app.evaluate(lookOf("[data-delete-item-block]")), at("the Delete item block"));
      // 36 Add from starter list: category chips and the rows.
      await app.open("shop", width, 800);
      await app.menuRow("Items", { menu: "^Open menu$|^Menu$" });
      await app.steps(["Add from starter list"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[role=group] button[aria-pressed]")`), "the starter chips");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("starter list"), TICK_BOX);
      const chips = await app.evaluate(looksOf("[role=group] > button[aria-pressed]"));
      const chosen = await app.evaluate(`[...document.querySelectorAll("[role=group] > button[aria-pressed]")].map((b) => ({ pressed: b.getAttribute("aria-pressed") === "true", tick: Boolean(b.querySelector("[data-chip-tick]")) }))`);
      chips.forEach((chip, index) => {
        if (chosen[index].pressed) {
          assertSelectedLook(chip, at(`starter chip ${chip.text} chosen`));
          assert.notEqual(chip.bg, "rgb(6, 78, 59)", at(`starter chip ${chip.text}: never the filled dark green`));
          assert.equal(chosen[index].tick, true, at(`starter chip ${chip.text}: the tick`));
        } else {
          assertSecondaryTint(chip, at(`starter chip ${chip.text}`));
        }
        assert.ok(chip.height >= 44, at(`starter chip ${chip.text} keeps 44px`));
      });
      assert.ok(chosen.some((chip) => chip.pressed), at("one starter chip is chosen"));
      const starterRows = await app.evaluate(looksOf("main button[aria-pressed]:has([data-tick-box])"));
      assert.ok(starterRows.length >= 1, at("the starter rows"));
      for (const row of starterRows.slice(0, 5)) assertSecondaryTint(row, at(`starter row ${row.text}`));
      assert.equal(await app.evaluate("document.documentElement.scrollWidth > innerWidth"), false, at("starter list: nothing overflows"));
      // 80 Stock arrived with one line: the lines panel and the − + keys.
      await app.open("shop", width, 900);
      await app.menuRow("Items", { menu: "^Open menu$|^Menu$" });
      await app.steps(["^Stock arrived$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "the tiles");
      await app.click("^Bread, ");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-arrived-on]")`), "the line");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("Stock arrived"));
      const keys = await app.evaluate(looksOf("main section button[aria-label]"));
      const more = keys.find((key) => /^More/i.test(key.text) || key.text === "+");
      assert.ok(keys.length >= 3, at("the − + and remove keys"));
      assertSecondaryTint(more ?? keys[1], at("the + key"));
      for (const key of keys) assert.ok(key.height >= 48, at(`${key.text} keeps 48px`));
      // Each line is a card of its own (29 Dec 2026, picture stock-0-stock-arrived).
      assertHairline(await app.evaluate(lookOf("[data-stock-line]")), at("a line of Stock arrived"));
      // 81 Count stock.
      await app.open("shop", width, 800);
      await app.menuRow("Items", { menu: "^Open menu$|^Menu$" });
      await app.steps(["^Count stock$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-count-row]")`), "the count rows");
      assertNoHeavyBorders(await heavy(app), at("Count stock"));
      for (const row of await app.evaluate(looksOf("[data-count-row]"))) assertHairline(row, at(`count row ${row.text.slice(0, 12)}`));
    }
  });
});

const SETUP_SEEDS = { ...SEEDS, firstRun: `await openFreshShop(); await setPreference("posSetupCompleted", false);` };

test("group 4, My money, Settings and setup: cards are the hairline, the chosen period has a corner tick, tiles, rows, the eye and the chips are the tint, Save off is the disabled grey (340, 360px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SETUP_SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      const at = (what) => `${width} ${what}`;
      // 33 My money.
      await app.open("owed", width, 800);
      await app.menuRow("My money", { menu: "^Open menu$|^Menu$" });
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-tiles] > button")`), "33");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("33 My money"), KEPT);
      assertSecondaryTint(await app.evaluate(lookOf("[data-hide-amounts]")), at("33 the eye button"));
      // rules_global.strips (25 Dec 2026): the cards with a list are tinted, with the same hairline.
      const cards = await app.evaluate(looksOf("main .rounded-\\[18px\\].bg-white, main [data-strip-card]"));
      assert.ok(cards.length >= 2, at("33 the cards"));
      for (const card of cards) assertHairline(card, at(`33 card ${card.text.slice(0, 16)}`));
      for (const tile of await app.evaluate(looksOf("[data-tiles] > button"))) {
        assertSecondaryTint(tile, at(`33 ${tile.text.slice(0, 16)}`));
        assert.ok(tile.height >= 48, at(`33 ${tile.text.slice(0, 16)} keeps 48px`));
      }
      // sweep_30b point 3 (23 Dec 2026): the chosen period has the tick of every chip, in its corner, and its 2px line is
      // the 1px border plus 1px inside it (point 15a had no tick here: it did not fit before the words).
      const periods = await app.evaluate(`[...document.querySelectorAll("main button")].filter((b) => /^(Today|This week|This month)$/.test(b.textContent.trim())).map((b) => ({ text: b.textContent.trim(), selected: b.getAttribute("aria-pressed") === "true" || b.getAttribute("aria-selected") === "true" || b.dataset.selected === "true", tick: Boolean(b.querySelector("svg, [data-chip-tick]")), border: parseFloat(getComputedStyle(b).borderTopWidth), shadow: getComputedStyle(b).boxShadow, color: getComputedStyle(b).borderTopColor }))`);
      assert.equal(periods.length, 3, at("33 the three period chips"));
      for (const chip of periods) assert.equal(chip.tick, chip.selected, at(`33 ${chip.text}: a tick only when chosen`));
      const chosen = periods.find((chip) => chip.selected);
      assert.ok(chosen && chosen.border + insetLine(chosen.shadow) === 2 && chosen.color === "rgb(3, 84, 63)", at("33 the chosen period: 2px dark-green border"));
      // The Other dates sheet: quick rows are the tint, the sheet edge the hairline.
      await app.click("^Other dates$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-other-dates-sheet] [role=dialog]")`), "the Other dates sheet");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("33 Other dates"));
      const sheet = await app.evaluate(lookOf("[data-other-dates-sheet] [role=dialog]"));
      assert.equal(sheet.top.width, 1, at("the sheet edge is 1px"));
      assert.equal(sheet.top.color, "rgb(226, 232, 240)", at("the sheet edge is the hairline"));
      const quick = await app.evaluate(looksOf("[data-other-dates-sheet] [role=dialog] button.min-h-14"));
      assert.ok(quick.length >= 3, at("the quick-range rows"));
      for (const row of quick) assertSecondaryTint(row, at(`quick row ${row.text}`));
      // 47 Settings, then 63 Shop with nothing changed: Save is the disabled grey.
      await app.open("shop", width, 800);
      await app.openMenu("^Open menu$|^Menu$");
      await app.steps(["^Settings$"]);
      // On the phone the shop name and its Save are on 47 itself.
      await waitFor(() => app.evaluate(`!!document.querySelector("#settings-shop main button[type=submit], [aria-labelledby=settings-shop] button[type=submit], main form button[type=submit]")`), "47 with the shop name");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("47 Settings"), KEPT);
      const save = await app.evaluate(`(() => { const b = [...document.querySelectorAll("main button[type=submit]")].find((el) => el.textContent.trim() === "Save"); const cs = getComputedStyle(b); return { bg: cs.backgroundColor, color: cs.color, disabled: b.disabled, border: cs.borderTopColor }; })()`);
      assert.equal(save.disabled, true, at("63 Save is off with nothing changed"));
      assert.deepEqual([save.bg, save.color], ["rgb(226, 232, 240)", "rgb(100, 116, 139)"], at("63 Save off is the disabled grey"));
      assert.equal(save.border, "rgba(0, 0, 0, 0)", at("63 Save has no outline"));
      // 21 How do you want to sell: the chosen tile keeps fill + 2px border + tick, the other is the tint.
      await app.open("firstRun", width, 800);
      await waitFor(() => app.evaluate(`document.querySelectorAll("main button[aria-pressed]").length === 2 && !document.querySelector("main button[aria-pressed]").disabled`), "21");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("21"));
      const modes = await app.evaluate(`[...document.querySelectorAll("main button[aria-pressed]")].map((b) => ({ pressed: b.getAttribute("aria-pressed") === "true", tick: Boolean(b.querySelector("[data-mode-tick]")), height: b.getBoundingClientRect().height }))`);
      const modeLooks = await app.evaluate(looksOf("main button[aria-pressed]"));
      modeLooks.forEach((look, index) => {
        assert.ok(modes[index].height >= 110, at(`21 ${look.text.slice(0, 14)} keeps 110px`));
        if (modes[index].pressed) {
          assertSelectedLook({ ...look, top: { ...look.top, color: look.top.color === "oklch(0.378 0.077 168.94)" ? "rgb(3, 84, 63)" : look.top.color } }, at(`21 ${look.text.slice(0, 14)} chosen`));
          assert.equal(modes[index].tick, true, at("21 the chosen tile has a tick"));
        } else {
          assertSecondaryTint(look, at(`21 ${look.text.slice(0, 14)}`));
        }
      });
      assert.equal(await app.evaluate("document.documentElement.scrollWidth > innerWidth"), false, at("21: nothing overflows"));
    }
  });
});

test("group 5, shared: the read-only sale lines card on 55 and Sale recorded is the 1px hairline with 17px padding, a disabled primary is the disabled grey (340, 360px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      const at = (what) => `${width} ${what}`;
      // layout_v2 point 8 step b (V2-3): on the phone 55 is a sheet (a dialog, outside main) over Sell.
      const linesCard = `(() => { const el = [...document.querySelectorAll("main section.rounded-2xl, [data-charge-sheet] section.rounded-2xl, [data-sale-card]")].find((s) => s.offsetParent && /Bread ×/.test(s.textContent)); if (!el) return null; const cs = getComputedStyle(el); return { top: { width: parseFloat(cs.borderTopWidth), color: cs.borderTopColor }, padding: cs.paddingTop, text: el.textContent.slice(0, 30) }; })()`;
      await app.open("shop", width, 800);
      await app.toSell();
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "Sell");
      await app.click("^Bread, ");
      await sleep(200);
      await app.click("^Next · ");
      await waitFor(() => app.evaluate(linesCard), "55 the sale lines card");
      await sleep(250);
      const review = await app.evaluate(linesCard);
      assertHairline(review, at("55 the sale lines card"));
      assert.equal(review.padding, "17px", at("55 the card keeps its inside (17px inside a 1px edge)"));
      // Point 15b: a disabled primary on 55 (Done before a way to pay is chosen), when there is one, is the grey.
      const primaries = await app.evaluate(`[...document.querySelectorAll("main button[data-look=main]")].filter((b) => b.offsetParent && b.disabled).map((b) => { const cs = getComputedStyle(b); return { text: b.textContent.trim(), bg: cs.backgroundColor, color: cs.color, opacity: cs.opacity }; })`);
      for (const button of primaries) {
        assert.deepEqual([button.bg, button.color, button.opacity], ["rgb(226, 232, 240)", "rgb(100, 116, 139)", "1"], at(`55 ${button.text}: the disabled grey, not a faded green`));
      }
      await app.click("^Cash$");
      await app.click("^Done$");
      // V2-4: the phone's cash sale ends on Sell with the strip; Sale recorded is its Details (view mode).
      await app.click("^Details$");
      await waitFor(async () => { const card = await app.evaluate(linesCard); return card && !/How is it paid/.test(await app.evaluate("document.body.innerText")); }, "Sale recorded");
      await sleep(400);
      const recorded = await app.evaluate(linesCard);
      assertHairline(recorded, at("Sale recorded the lines card"));
      // rules_global.strips (25 Dec 2026): the lines of a recorded sale are strips in a tinted card, 9px above them.
      assert.equal(recorded.padding, "9px", at("Sale recorded has the inside of a strip card"));
    }
  });
});

test("group 6, Home, Today's transactions and Sell with items: cards and rows are the hairline, the mode switch, − + keys, the bin and the quantity button are the tint (340, 360px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      const at = (what) => `${width} ${what}`;
      // 22 Home: the Owed card and the transactions card.
      await app.open("owed", width, 800);
      await app.toHome(); // Home's content is the Money tab root since the V2-1 shell opens on Sell.
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-owed-card]")`), "22");
      await sleep(250);
      assertHairline(await app.evaluate(lookOf("[data-owed-card]")), at("22 the Owed card"));
      const homeTransactions = await app.evaluate(lookOf("[data-home-transactions]"));
      if (homeTransactions) assertHairline(homeTransactions, at("22 the transactions card"));
      // Today's transactions: every row is the hairline.
      await app.menuRow("Today’s transactions");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-owed-card]") && document.querySelectorAll("article[role=listitem]").length >= 1`), "the transaction rows");
      await sleep(250);
      // The menu drawer (its Close menu button) is the stacked header and menu, not in this run: main only.
      assertNoHeavyBorders(await app.evaluate(HEAVY_BORDERS("main")), at("Today’s transactions"), KEPT);
      for (const row of await app.evaluate(looksOf("article[role=listitem]"))) assertHairline(row, at(`transaction row ${row.text.slice(0, 16)}`));
      // 20 Sell with items, one line: the switch, the line controls and the lines panel.
      await app.open("shop", width, 800);
      await app.toSell();
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "Sell");
      await app.click("^Bread, ");
      await sleep(300);
      // Kept: "Show this sale" looks like a tile in the sale (owner decision ROW LOOK, 14 Dec 2026, saleSheet20).
      const SALE_ROW = (hit) => "data-sale-summary" in hit.data;
      assertNoHeavyBorders(await heavy(app), at("20 Sell with items"), (hit) => KEPT(hit) || SALE_ROW(hit));
      assert.equal(await app.evaluate("document.documentElement.scrollWidth > innerWidth"), false, at("20: nothing overflows"));
      // The sale sheet: Less, Quantity, More and Remove are the tint (Remove keeps its red icon), 48px.
      await app.click("^Show this sale$");
      await waitFor(() => app.evaluate(`!!document.querySelector("button[aria-label='Quantity Bread']")`), "the sale sheet");
      await sleep(300);
      // The tile's pill is also "Less Bread" (27 Dec 2026); the line's buttons are read here.
      const line = (label) => `button[aria-label='${label}']:not([data-tile-less])`;
      for (const label of ["Less Bread", "Quantity Bread", "More Bread"]) {
        const look = await app.evaluate(lookOf(line(label)));
        // sweep_30b point 6 (23 Dec 2026): Less is off at a quantity of 1 and has the one disabled look, the filled grey.
        if (label === "Less Bread") {
          assert.equal(await app.evaluate(`document.querySelector("${line(label)}").disabled`), true, at("Less is off at 1"));
          assertDisabledGrey(look, at(label));
        } else assertSecondaryTint(look, at(label));
        assert.ok(look.height >= 48, at(`${label} keeps 48px`));
      }
      const bin = await app.evaluate(lookOf("button[aria-label='Remove Bread']"));
      // 16b a: the secondary look is white with the 1px #94A3B8 line (was the tint, no line).
      assert.equal(bin.bg, "rgb(255, 255, 255)", at("Remove: the secondary white"));
      assert.equal(bin.top.width, 1, at("Remove: the 1px hairline, no dark outline"));
      assert.equal(bin.top.color, "rgb(148, 163, 184)", at("Remove: the #94A3B8 line"));
      assertNoHeavyBorders(await heavy(app), at("20 the sale sheet"), (hit) => KEPT(hit) || SALE_ROW(hit));
      // 15 Sell by amount: the Items | Amount switch, the unselected side is the tint.
      await app.open("shop", width, 800);
      await app.sellByAmount();
      await sleep(250);
      const switchRadios = await app.evaluate(looksOf("[role=radiogroup] > button[role=radio][aria-checked=false]"));
      assert.ok(switchRadios.length >= 1, at("15 the unselected mode"));
      for (const radio of switchRadios) assertSecondaryTint(radio, at(`15 mode ${radio.text}`));
      assertNoHeavyBorders(await heavy(app), at("15 Sell by amount"), KEPT);
    }
  });
});

// A progress bar keeps its 2px dark-green frame: it is a meter, its empty part is white and needs the frame.
const METER = (hit) => hit.data["data-meter"] !== undefined;

test("group 3, debts and suppliers: 32 Owed, 29 the debtor, 25 and 26 Collect, 17 and 18 Owe, Add debt, 45 and 46 suppliers have no 2px dark outline at rest (340, 360px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      const at = (what) => `${width} ${what}`;
      const allowed = (hit) => KEPT(hit) || METER(hit);
      // 32 Owed, then 29 Kwabena (late).
      await app.open("owed", width, 800);
      await app.steps(["^Owed$"]);
      await waitFor(() => app.evaluate(`document.querySelectorAll("article[role=listitem]").length >= 2`), "32 with its people");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("32 Owed"), allowed);
      for (const card of await app.evaluate(looksOf("article[role=listitem]"))) assertHairline(card, at("32 a person card"));
      await app.click("^Open Kwabena");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-row=debtor-header]")`), "29");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("29 the debtor"), allowed);
      assertHairline(await app.evaluate(lookOf("[data-row=debtor-header]")), at("29 the header card"));
      assertSecondaryTint(await app.evaluate(lookOf("[data-row=debtor-header] button")), at("29 Edit contact"));
      const actions = await app.evaluate(looksOf("[data-row=debtor-actions] > *"));
      assert.equal(actions[0].top.width, 2, at("29 Collect keeps its 2px frame (transparent)"));
      assert.equal(actions[0].top.color, "rgba(0, 0, 0, 0)", at("29 Collect: no outline on the filled button"));
      for (const action of actions.slice(1)) if (!/Call/.test(action.text) || action.bg !== "rgb(226, 232, 240)") assertSecondaryTint(action, at(`29 ${action.text}`));
      for (const action of actions) assert.ok(action.height >= 48, at(`29 ${action.text} keeps 48px`));
      // 25 Collect sheet, 26 Pay part.
      await app.open("owed", width, 800);
      await app.toHome();
      await app.click("^Collect payment from Kwabena");
      await waitFor(() => app.evaluate(`!!document.querySelector("section[role=dialog]")`), "25");
      await sleep(400);
      assertNoHeavyBorders(await heavy(app), at("25 Collect"), allowed);
      const sheet = await app.evaluate(lookOf("section[role=dialog]"));
      assert.equal(sheet.top.width, 1, at("25 the sheet edge is a 1px line"));
      assertSecondaryTint(await app.evaluate(lookOf("section[role=dialog] button[aria-label^=Close]")), at("25 Close"));
      const payPart = (await app.evaluate(looksOf("section[role=dialog] button"))).find((look) => /^Pay part$/.test(look.text));
      assertSecondaryTint(payPart, at("25 Pay part"));
      await app.click("^Pay part$");
      await waitFor(() => app.evaluate(`!!document.querySelector("output[aria-live]")`), "26");
      assertNoHeavyBorders(await heavy(app), at("26 Pay part"), allowed);
      assertHairline(await app.evaluate(lookOf("section:has(> output[aria-live])")), at("26 the amount box"));
      // 17 Who owes you, 18 When will they pay.
      await app.open("owed", width, 800);
      await app.steps(["sell:amount", "^5$", "^Next · ", "^Owe$", "^Next$"]);
      await waitFor(() => app.evaluate(`document.querySelectorAll("main button[aria-pressed]").length >= 2`), "17");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("17 Who owes you"), allowed);
      for (const row of await app.evaluate(looksOf('main button[aria-pressed="false"]:has(> span.rounded-full)'))) assertHairline(row, at(`17 ${row.text.slice(0, 12)}`));
      await app.click("^[AK]?Amoto");
      await sleep(250);
      const chosenPerson = await app.evaluate(lookOf('main button[aria-pressed="true"]'));
      assert.equal(chosenPerson.top.width, 2, at("17 the chosen person keeps a 2px dark-green border"));
      assert.notEqual(chosenPerson.bg, "rgb(255, 255, 255)", at("17 the chosen person keeps its selected fill"));
      await app.click("^Next");
      await waitFor(() => app.evaluate(visible("/^A little at a time/")), "18");
      assertNoHeavyBorders(await heavy(app), at("18 When will they pay"), allowed);
      const little = (await app.evaluate(looksOf("main button"))).find((look) => /^A little at a time/.test(look.text));
      assertSecondaryTint(little, at("18 A little at a time"));
      // Add debt: the amount box and the Taken on toggle.
      await app.open("owed", width, 800);
      await app.steps(["^Owed$", "Add debt$", "^[AK]?Amoto", "^Next"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-debt-amount]")`), "Add debt amount");
      assertNoHeavyBorders(await heavy(app), at("Add debt"), allowed);
      assertHairline(await app.evaluate(lookOf("[data-debt-amount]")), at("Add debt the amount box"));
      assertSecondaryTint(await app.evaluate(lookOf("main button[aria-expanded]")), at("Add debt the Taken on toggle"));
      // 45 Who do you owe? (stock on credit), 46 the supplier Pay sheet.
      await app.open("owed", width, 900);
      await app.steps(["tab:Home", "^Money spent", "type:10", "^Stock$", "^No$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[role=radiogroup] [role=radio]")`), "45");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("45 Who do you owe"), allowed);
      for (const row of await app.evaluate(looksOf('[role=radiogroup] [role=radio][aria-checked="false"][data-supplier-id]:not([data-look])'))) assertHairline(row, at(`45 ${row.text}`));
      await app.open("owed", width, 800);
      await app.menuRow("My money", { menu: "^Open menu$|^Menu$" });
      await app.steps(["You owe suppliers"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-supplier]")`), "46");
      await app.click("^Pay");
      await waitFor(() => app.evaluate(visible("/^Record payment$/")), "the Pay sheet");
      await sleep(300);
      assertNoHeavyBorders(await heavy(app), at("46 Pay sheet"), allowed);
      assertSecondaryTint(await app.evaluate(lookOf("[role=dialog] [data-sheet-header] button")), at("46 the X"));
    }
  });
});

test("group 2, MoMo and Split: the 61 tiles, 62 Copy and its card, the network buttons, Resend, the Split rows, amount chips, remove keys and Add the rest tiles have no 2px dark outline at rest (340, 360px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      const at = (what) => `${width} ${what}`;
      const allowed = (hit) => KEPT(hit) || SWITCH(hit);
      // 61 How will they pay, then 62 Customer sends.
      await app.open("momo", width, 800);
      await app.steps(["sell:amount", "^5$", "^Next · ", "^MoMo$", "^Next$"]);
      await waitFor(() => app.evaluate(visible("/^Customer sends to my number/")), "61");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("61 How will they pay"), allowed);
      const tiles = await app.evaluate(looksOf("main button:has(> svg + span > b)"));
      assert.ok(tiles.length >= 2, at("the 61 tiles"));
      assertSecondaryTint(tiles[0], at(`61 tile ${tiles[0].text.slice(0, 20)}`));
      for (const tile of tiles) assert.ok(tile.height >= 92, at(`61 tile keeps 92px (${tile.height})`));
      await app.steps(["Customer sends to my number"]);
      await waitFor(() => app.evaluate(`!!document.querySelector('button[aria-label="Copy number"]')`), "62");
      assertNoHeavyBorders(await heavy(app), at("62 Customer sends"), allowed);
      assertSecondaryTint(await app.evaluate(lookOf('button[aria-label="Copy number"]')), at("62 Copy"));
      assertHairline(await app.evaluate(lookOf('section:has(> div > button[aria-label="Copy number"])')), at("62 the number card"));
      // Settings, MoMo: the switch on, the three network buttons.
      await app.open("momo", width, 800);
      await app.openMenu("^Open menu$|^Menu$");
      await app.steps(["^Settings$"]);
      await sleep(300);
      await app.click("^MoMo payments");
      await waitFor(() => app.evaluate(`!!document.querySelector('button[role=switch][aria-label="Customer sends to my number"]')`), "the MoMo switch");
      if (await app.evaluate(`document.querySelector('button[role=switch][aria-label="Customer sends to my number"]').getAttribute("aria-checked") !== "true"`)) {
        await app.evaluate(`document.querySelector('button[role=switch][aria-label="Customer sends to my number"]').click()`);
      }
      await waitFor(() => app.evaluate(`!!document.querySelector("fieldset button[aria-pressed]")`), "the network buttons");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("Settings MoMo"), allowed);
      const networks = await app.evaluate(`[...document.querySelectorAll("fieldset button[aria-pressed]")].map((b) => ({ pressed: b.getAttribute("aria-pressed") === "true", cut: b.scrollWidth > b.clientWidth + 0.5 }))`);
      const networkLooks = await app.evaluate(looksOf("fieldset button[aria-pressed]"));
      networkLooks.forEach((look, index) => {
        if (networks[index].pressed) assertSelectedLook(look, at(`network ${look.text} chosen`));
        else assertSecondaryTint(look, at(`network ${look.text}`));
        assert.ok(look.height >= 56, at(`network ${look.text} keeps 56px`));
        assert.equal(networks[index].cut, false, at(`network ${look.text} is whole`));
      });
      assert.ok(networks.some((network) => network.pressed), at("MTN is chosen"));
      // MoMo setup (Phone request: set up): the payout network buttons.
      if (await app.evaluate(`!!document.querySelector('button[aria-label="Phone request: set up"]')`)) {
        await app.evaluate(`document.querySelector('button[aria-label="Phone request: set up"]').click()`);
        await waitFor(() => app.evaluate(`!!document.querySelector('button[aria-label^="Payout "]')`), "the payout networks");
        assertNoHeavyBorders(await heavy(app), at("MoMo setup"), allowed);
        for (const look of await app.evaluate(looksOf('button[aria-label^="Payout "][aria-pressed="false"]'))) assertSecondaryTint(look, at(look.text));
      }
      // 16 Split: one part, then Cash 3 with the Add the rest tiles.
      await app.open("momo", width, 800);
      await app.steps(["sell:amount", "^8$", "^Split$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-split-row]")`), "16");
      await app.steps(["^Edit Cash amount$", "type:3", "^Save$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[role=status][aria-live]") && /Left to pay/.test(document.body.innerText)`), "Left to pay");
      await sleep(250);
      assertNoHeavyBorders(await heavy(app), at("16 Split"), allowed);
      for (const row of await app.evaluate(looksOf("[data-split-row]"))) assertHairline(row, at("16 a split row"));
      assertSecondaryTint(await app.evaluate(lookOf('button[aria-label="Edit Cash amount"]')), at("16 the Cash amount chip"));
      assert.equal(await app.evaluate(`getComputedStyle(document.querySelector('button[aria-label="Edit Cash amount"] span')).color`), "rgb(15, 23, 42)", at("16 the chip amount stays #0F172A"));
      const removeKey = await app.evaluate(lookOf('button[aria-label^="Remove"]'));
      if (removeKey) assertSecondaryTint(removeKey, at("16 the remove key"));
      const addRest = await app.evaluate(looksOf("main .grid > button:has(> svg):not([data-look])"));
      assert.ok(addRest.length >= 2, at("16 the Add the rest tiles"));
      for (const tile of addRest) { assertSecondaryTint(tile, at(`16 Add the rest ${tile.text}`)); assert.equal(tile.height, 76, at(`16 ${tile.text} keeps 76px`)); }
      await app.steps(["^MoMo$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("#split-draft-amount")`), "the MoMo amount editor");
      assertNoHeavyBorders(await heavy(app), at("16 the amount editor"), allowed);
      assertHairline(await app.evaluate(lookOf("section:has(#split-draft-amount)")), at("16 the amount editor panel"));
      assert.equal(await app.evaluate("document.documentElement.scrollWidth > innerWidth"), false, at("16: nothing overflows"));
    }
  });
});
