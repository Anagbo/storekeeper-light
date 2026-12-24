import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS as LOOK_SEEDS } from "./helpers/lookChecks.js";
import { onHome, toHome, until, withSetupShops } from "./helpers/setupCardEdge.js";

// Run S3 in real Edge (rules_global.items_page points 4 to 8, 10 and 11, and chunk_room): Back on Items from the setup card,
// Cancel on a new item, the price's words, the line of Settings in the Menu, the starter list at every item count, the wide
// Sell buttons, the wide cost field, and the credit screens that load when they are opened.
// S3_SHOTS_DIR=<folder> also writes the pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.S3_SHOTS_DIR ?? "";
const PRICE_WORDS = "Selling price for one";

// The app's own start with somebody signed in, so roles and names are as in a shop. 24 items and one without a price:
// more than the setup card's 20. Sugar is in the starter list too.
const shop = ({ role = "owner", name = "Ama Mensah" } = {}) => `
  const { recordStockArrived } = await import("./src/db/stock.js");
  const { appDb } = await import("./src/db/appDb.js");
  const { loadAuth } = await import("./src/sync/auth.js");
  const shopId = await openFreshShop();
  await setPreference("sellMode", "items");
  await setPreference("signatureThresholdPesewas", 100);
  const bread = await createProduct({ name: "Bread", pricePesewas: 1500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
  await recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 12000, unitCostPesewas: 1000 }], now: Date.now() - 86400000 });
  await createProduct({ name: "Sugar", pricePesewas: 800 });
  await createProduct({ name: "Candles" });
  for (let n = 1; n <= 22; n += 1) await createProduct({ name: "Item " + String(n).padStart(2, "0"), pricePesewas: 500 });
  const dueDate = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
  await recordCreditSale({ name: "Kojo Boateng", phone: "0244123456", amountPesewas: 2700, dueDate, now: Date.now() - 86400000 });
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: ${JSON.stringify(role)}, shopIds: [shopId], phone: "+233244123456", name: ${JSON.stringify(name)} });
  await becomeRole(shopId, ${JSON.stringify(role)});
  await loadAuth();`;
const seeds = { fresh: LOOK_SEEDS.fresh, owner: shop(), salesperson: shop({ role: "salesperson" }), longName: shop({ name: "Christabella Mensah" }), veryLongName: shop({ name: "Christabellakonaduyiadomwaa Mensah" }) };
const inShops = (run) => withEdgeApp({ seeds, env: ENV, startUp: true }, run);

async function shoot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}
const is = (app, expression, what) => waitFor(() => app.evaluate(`Boolean(${expression})`), what);
async function titled(app, title) {
  try {
    await is(app, `[...document.querySelectorAll("h1, h2")].some((h) => h.getClientRects().length && !h.closest("[inert]") && h.textContent.trim() === ${JSON.stringify(title)})`, `the title ${title}`);
  } catch (error) {
    throw new Error(`${error.message}; the page says: ${(await app.evaluate("document.body.innerText")).replace(/\s+/g, " ").slice(0, 400)}`);
  }
}
const noSidewaysScroll = async (app, at) => assert.equal(await app.evaluate("document.documentElement.scrollWidth > innerWidth"), false, `${at}: nothing scrolls sideways`);
async function open(app, seed, width, height) {
  await app.open(seed, width, height);
  await is(app, `document.querySelector("[data-tab-bar], [data-side-nav]")`, "the app's start");
}
async function openItems(app, seed, width, height) {
  await open(app, seed, width, height);
  await app.tab("Items");
  await titled(app, "Items");
  await is(app, `document.querySelector("[data-item-name]")`, "the items");
  await sleep(300);
}
// The first drawn element whose own words are these: its box and how many lines the words take.
const wordsAt = (app, words) => app.evaluate(`(() => {
  const el = [...document.querySelectorAll("body *")].find((one) => one.getClientRects().length && !one.closest("[inert]") && [...one.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim() === ${JSON.stringify(words)}));
  if (!el) return null;
  const range = document.createRange();
  range.selectNodeContents([...el.childNodes].find((node) => node.nodeType === 3 && node.textContent.trim() === ${JSON.stringify(words)}));
  const r = range.getBoundingClientRect();
  return { lines: new Set([...range.getClientRects()].map((one) => Math.round(one.top))).size, left: r.left, right: r.right, top: r.top, bottom: r.bottom, innerWidth };
})()`);
const says = (app, words) => app.evaluate(`document.body.innerText.includes(${JSON.stringify(words)})`);

const BACK = `[...document.querySelectorAll("main button[aria-label=Back]")].some((b) => b.offsetParent)`;
test("Items opened from the setup card at 340 and 360px has Back, to Home; from the bottom bar it has none (point 5)", { skip, timeout: 300_000 }, async () => {
  await withSetupShops(async (app) => {
    for (const [width, height] of [[340, 667], [360, 740]]) {
      await app.open("newItems", width, height);
      await toHome(app);
      await app.click("^Add items$");
      await titled(app, "Items");
      await sleep(300);
      await shoot(app, `items-from-setup-card-${width}`);
      assert.equal(await app.evaluate(BACK), true, `${width}px: Back from the setup card`);
      await noSidewaysScroll(app, `${width}px`);
      await app.click("^Back$");
      await onHome(app);
      await app.tab("Items");
      await titled(app, "Items");
      await sleep(300);
      assert.equal(await app.evaluate(BACK), false, `${width}px: no Back from the bottom bar`);
    }
    // The setup card's own limit of 20 stays (point 4).
    await app.open("manyUnpriced", 360, 740);
    await toHome(app);
    await until(app, "1 of 3 done | Add items (Done) | Receive MoMo payments | Connect my shop", "21 items without a price: no price row on the card");
  });
});

const PANE = `(() => { const form = document.querySelector("[data-items-pane]"); return form && { title: form.querySelector("#item-pane-title").textContent.trim(), name: form.querySelector("input").value }; })()`;
test("New item at 1280px: Cancel shows the item open before; with a name typed it asks first (point 6)", { skip, timeout: 300_000 }, async () => {
  await inShops(async (app) => {
    const pane = (title) => waitFor(async () => (await app.evaluate(PANE))?.title === title, title);
    await openItems(app, "owner", 1280, 720);
    await app.click("^Bread");
    await pane("Edit item · Bread");
    await app.click("New item$");
    await pane("New item");
    await sleep(300);
    await shoot(app, "new-item-cancel-1280");
    await app.click("^Cancel$");
    await pane("Edit item · Bread");
    assert.equal((await app.evaluate(PANE)).name, "Bread");

    await app.click("New item$");
    await pane("New item");
    await app.evaluate(`document.querySelector("[data-items-pane] input").focus(), true`);
    await app.type("Milo");
    await app.click("^Cancel$");
    await waitFor(() => says(app, "Leave without saving?"), "the question");
    assert.equal((await app.evaluate(PANE)).title, "New item", "nothing is left before the answer");
    await app.click("^Leave");
    await pane("Edit item · Bread");
  });
});

test("the item form says Selling price for one on one line at 340 and 1280px; Sell and Owed keep their words (point 7)", { skip, timeout: 300_000 }, async () => {
  await inShops(async (app) => {
    for (const [width, height] of [[340, 667], [1280, 720]]) {
      await openItems(app, "owner", width, height);
      for (const [name, opener] of [["Edit item", "^Bread"], ["New item", "New item$"]]) {
        if (name === "New item" && width < 768) await app.tab("Items");
        await app.click(opener);
        const words = await waitFor(() => wordsAt(app, PRICE_WORDS), `${width}px, ${name}: ${PRICE_WORDS}`);
        assert.ok(words.lines === 1 && words.left >= 0 && words.right <= words.innerWidth, `${width}px, ${name}: on one line (${JSON.stringify(words)})`);
        await noSidewaysScroll(app, `${width}px, ${name}`);
      }
      await open(app, "owner", width, height);
      await app.tab("Sell");
      await app.allItems();
      assert.equal(await says(app, PRICE_WORDS), false, `${width}px: not on Sell`);
      await app.click("^Candles");
      await waitFor(() => says(app, "How much is Candles?"), `${width}px: the price of an item without one`);
      assert.ok(await wordsAt(app, "Price for one"), `${width}px: Sell says Price for one`);
      assert.equal(await says(app, PRICE_WORDS), false);
      await open(app, "owner", width, height);
      await app.tab("Owed");
      await app.steps(["Add debt$", "Kojo Boateng", "^Next"]);
      await waitFor(() => says(app, "How much do they owe?"), `${width}px: the amount on Owed`);
      assert.equal(await says(app, PRICE_WORDS), false, `${width}px: not on Owed`);
    }
  });
});

const HINT = "Shop, sellers, how you sell";
const SETTINGS_ROW = `(() => {
  const row = document.querySelector("[data-account-row=SettingsProfitTools]");
  const sheet = row.closest("aside").getBoundingClientRect(), r = row.getBoundingClientRect();
  return { text: row.innerText.replace(/\\s+/g, " ").trim(), details: row.querySelectorAll("[data-account-detail]").length, inside: r.left >= sheet.left && r.right <= sheet.right + 0.5 && r.right <= innerWidth };
})()`;
test("the Menu at 340 and 360px: the line of Settings for the owner on one line, none for a salesperson (point 8)", { skip, timeout: 300_000 }, async () => {
  await inShops(async (app) => {
    for (const [width, height] of [[340, 667], [360, 740]]) for (const role of ["owner", "salesperson"]) {
      const at = `${role} at ${width}px`;
      await open(app, role, width, height);
      await app.openMenu();
      await is(app, `document.querySelector("[data-account-row=SettingsProfitTools]")`, `${at}: the Menu`);
      await sleep(300);
      await shoot(app, `menu-${role}-${width}`);
      const row = await app.evaluate(SETTINGS_ROW);
      assert.deepEqual(row, { text: role === "owner" ? `Settings ${HINT}` : "Settings", details: role === "owner" ? 1 : 0, inside: true }, at);
      if (role === "owner") assert.equal((await wordsAt(app, HINT)).lines, 1, `${at}: on one line`);
      await noSidewaysScroll(app, at);
    }
  });
});

const STARTER = `(() => {
  const main = document.querySelector("main");
  const button = [...main.querySelectorAll("button")].find((b) => b.offsetParent && /Add from starter list$/.test((b.getAttribute("aria-label") || b.textContent).trim()));
  const names = [...main.querySelectorAll("[data-item-name]")].filter((el) => el.offsetParent);
  if (!button) return { shown: false, rows: names.length };
  const top = button.getBoundingClientRect().top;
  return { shown: true, rows: names.length, afterList: names.every((el) => el.getBoundingClientRect().bottom <= top), aboveList: names.every((el) => el.getBoundingClientRect().top > top) };
})()`;
test("Add from starter list with 25 items, at 360 and 1280px; what the shop has is marked Added there (point 4)", { skip, timeout: 300_000 }, async () => {
  await inShops(async (app) => {
    for (const [width, height] of [[360, 740], [1280, 720]]) {
      const at = `${width}px`;
      await openItems(app, "owner", width, height);
      const all = await app.evaluate(STARTER);
      assert.ok(all.shown && all.rows > 0 && (width < 768 ? all.afterList : all.aboveList), `${at}: at the end of the list, in the header on wide (${JSON.stringify(all)})`);
      await app.click("None left$");
      const none = await waitFor(async () => { const seen = await app.evaluate(STARTER); return seen.rows === 0 && seen; }, `${at}: nothing under None left`);
      // On wide the button is in the header, not under the line.
      if (width < 768) assert.equal(none.shown, false, `${at}: not under the empty line`);
      await app.click("^All( items)?\\b");
      await waitFor(async () => (await app.evaluate(STARTER)).rows > 0, `${at}: the list again`);

      await app.click("Add from starter list$");
      await is(app, `document.querySelector("[data-pinned-add]")`, `${at}: the starter list`);
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-added]").length > 0`), `${at}: Added rows`);
      const sugar = await app.evaluate(`(() => {
        const list = document.querySelector("[data-pinned-add]").parentElement;
        return { added: [...list.querySelectorAll("[data-added]")].map((row) => row.innerText.replace(/\\s+/g, " ").trim()), offered: [...list.querySelectorAll("button[aria-pressed]")].filter((b) => ["Bread", "Candles", "Sugar"].includes(b.textContent.trim())).length };
      })()`);
      assert.deepEqual([...sugar.added].sort(), ["Bread Added", "Candles Added", "Sugar Added"], `${at}: what the shop has is marked`);
      assert.equal(sugar.offered, 0, `${at}: and cannot be ticked`);
    }
  });
});

const MODE = `(() => {
  const group = document.querySelector('[role="radiogroup"][aria-label="How are you selling?"]');
  if (!group?.offsetParent) return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height }; };
  const [items, amount] = [...group.querySelectorAll("[role=radio]")];
  return { mode: group.querySelector("[aria-checked=true]").textContent.trim(), tick: !!group.querySelector("[aria-checked=true] [data-chip-tick]"), search: !!group.nextElementSibling.querySelector("input"), items: box(items), amount: box(amount), below: box(group.nextElementSibling) };
})()`;
test("Sell at 1024 and 1280px: Items and Amount are two halves of what is below them, in both modes; 360px as before (point 10)", { skip, timeout: 300_000 }, async () => {
  await inShops(async (app) => {
    for (const [width, height] of [[360, 740], [1024, 768], [1280, 720]]) {
      await open(app, "owner", width, height);
      await app.toSell();
      let before = null;
      for (const mode of ["Items", "Amount"]) {
        const at = `${mode} at ${width}px`;
        if (mode === "Amount") await app.sellByAmount();
        const seen = await waitFor(async () => { const now = await app.evaluate(MODE); return now?.mode === mode && now; }, at);
        await sleep(300);
        if (width >= 1024) await shoot(app, `sell-${mode.toLowerCase()}-${width}`);
        assert.ok(seen.tick, `${at}: the tick of the chosen one`);
        assert.ok(Math.abs(seen.items.width - seen.amount.width) <= 1, `${at}: equal halves (${JSON.stringify(seen)})`);
        assert.ok(Math.abs(seen.items.height - 48) < 1 && Math.abs(seen.amount.height - 48) < 1, `${at}: 48px high`);
        assert.ok(Math.abs(seen.items.left - seen.below.left) <= 1 && Math.abs(seen.amount.right - seen.below.right) <= 1, `${at}: the edges of what is below (${JSON.stringify(seen)})`);
        // Amount mode has no search field: its first box is the amount's card.
        assert.equal(seen.search, mode === "Items", `${at}: Find item is below on Items`);
        assert.ok(Math.abs(seen.amount.left - seen.items.right - (width < 768 ? 4 : 12)) < 0.5, `${at}: the gap (${JSON.stringify(seen)})`);
        await noSidewaysScroll(app, at);
        // Point 12, wide only: neither button moves or changes width when the mode changes.
        if (width < 768) continue;
        before ??= seen;
        for (const button of ["items", "amount"]) for (const edge of ["left", "width", "top"]) assert.ok(Math.abs(seen[button][edge] - before[button][edge]) < 0.5, `${at}: ${button} keeps its ${edge} (${JSON.stringify({ before, seen })})`);
      }
    }
  });
});

const fieldOf = (words) => `(() => {
  const label = [...document.querySelectorAll("label")].find((el) => el.getClientRects().length && !el.closest("[inert]") && el.textContent.trim().startsWith(${JSON.stringify(words)}));
  const box = label?.querySelector("[data-money-field]");
  if (!box) return null;
  const r = box.getBoundingClientRect();
  return { left: r.left, right: r.right, width: r.width };
})()`;
test("the item form at 1280px: What you paid for one is as wide as the price; Correct a delivery keeps 184px (point 11)", { skip, timeout: 300_000 }, async () => {
  await inShops(async (app) => {
    await openItems(app, "owner", 1280, 720);
    for (const [name, opener] of [["Edit item · Bread", "^Bread"], ["New item", "New item$"]]) {
      await app.click(opener);
      await waitFor(async () => (await app.evaluate(PANE))?.title === name, name);
      const price = await waitFor(() => app.evaluate(fieldOf(PRICE_WORDS)), `${name}: the price`);
      const cost = await waitFor(() => app.evaluate(fieldOf("What you paid for one")), `${name}: the cost`);
      assert.ok(Math.abs(price.left - cost.left) <= 1 && Math.abs(price.right - cost.right) <= 1, `${name}: the same edges (${JSON.stringify({ price, cost })})`);
    }
    await app.click("^Bread");
    await app.click("^Deliveries$");
    await app.click("^Correct");
    const paid = await waitFor(() => app.evaluate(fieldOf("Paid for one")), "Correct this delivery");
    assert.ok(Math.abs(paid.width - 184) <= 1, `184px (${paid.width})`);
  });
});

test("the credit screens and the signature, loaded when they are opened, work at 360 and 1280px (chunk_room)", { skip, timeout: 300_000 }, async () => {
  await inShops(async (app) => {
    for (const [width, height] of [[360, 740], [1280, 720]]) {
      const seen = async (name, title) => {
        await titled(app, title);
        await sleep(300);
        await shoot(app, `${name}-${width}`);
        await noSidewaysScroll(app, `${title} at ${width}px`);
      };
      await open(app, "owner", width, height);
      await app.steps(["sell:amount", "^5$", "^Owe$"]);
      await app.shows("New person$");
      await sleep(300);
      await shoot(app, `who-owes-you-${width}`);
      await app.steps(["Kojo Boateng", "^Next"]);
      await seen("when-will-they-pay", "When will Kojo Boateng pay?");
      await app.steps(["A little at a time"]);
      await seen("a-little-at-a-time", "A little at a time");
      await app.steps(["type:2", "^Today$", "^Split"]);
      await seen("first-payment-split", "Split payment");
      await app.click("^Back$");
      await titled(app, "A little at a time");
      await app.click("^Back$");
      await titled(app, "When will Kojo Boateng pay?");
      await app.steps(["^In 1 week$", "^Save · "]);
      await seen("signature", "Please sign");
      await app.click("^Skip for now$");
      await waitFor(() => says(app, "Saved as credit"), `${width}px: the credit is saved`);
      await sleep(300);
      await shoot(app, `saved-as-credit-${width}`);
    }
  });
});

// Every chip and tile that has a corner tick when it is chosen, on the page or sheet now open. One that is not chosen gets
// the tick it would have, for the measure only (choosing moves nothing, sweep_30b point 3). words: the boxes of the drawn
// text, cut to what an ellipsis leaves.
const TICKS = `(() => {
  const found = [];
  for (const button of document.querySelectorAll("[data-chip], [data-payment-tile], [data-look=add][aria-pressed], [data-look=add][role=radio], [role=radiogroup] [role=radio], button[aria-pressed]:has([data-mode-tick]), [data-range-chip]")) {
    if (!button.getClientRects().length || button.closest("[inert]") || button.disabled) continue;
    let tick = button.querySelector("[data-chip-tick], [data-tile-tick], [data-mode-tick], [data-range-tick]");
    const own = !!tick;
    if (!tick && button.matches("[data-option-card], [role=radio]:not([data-look])")) continue;
    if (!tick) {
      tick = document.createElement("span");
      tick.className = "h-4 w-4 " + (!button.matches("[data-chip]") ? "absolute right-1 top-1" : button.classList.contains("rounded-full!") ? "absolute right-2 -top-1" : "absolute right-0 -top-1");
      button.append(tick);
    }
    const t = tick.getBoundingClientRect();
    const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
    const words = [];
    while (walker.nextNode()) {
      const parent = walker.currentNode.parentElement;
      if (!walker.currentNode.textContent.trim() || parent.closest(".sr-only") || tick.contains(parent)) continue;
      const clip = getComputedStyle(parent).overflowX === "hidden" ? parent.getBoundingClientRect() : null;
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      for (const r of range.getClientRects()) words.push({ left: r.left, right: clip ? Math.min(r.right, clip.right) : r.right, top: r.top, bottom: r.bottom });
    }
    const covers = words.some((r) => Math.min(r.right, t.right) - Math.max(r.left, t.left) > 0.5 && Math.min(r.bottom, t.bottom) - Math.max(r.top, t.top) > 0.5);
    const box = button.getBoundingClientRect();
    found.push({ name: button.innerText.replace(/\\s+/g, " ").trim(), covers, lines: new Set(words.map((r) => Math.round(r.top))).size, height: Math.round(box.height), room: Math.round(Math.min(...words.map((r) => box.right - r.right))) });
    if (!own) tick.remove();
  }
  return found;
})()`;
const LITTLE = ["sell:amount", "^5$", "^Owe$", "Kojo Boateng", "^Next", "A little at a time"];
const TICK_SCREENS = [
  ["My money, the periods", ["tab:Money"]],
  ["Today’s transactions", ["tab:Home", "^Today’s transactions"]],
  ["Owed", ["tab:Owed"]],
  ["Collect", ["tab:Owed", "^Collect from Kojo"]],
  ["Items, the filter tiles", ["tab:Items"]],
  ["Edit item, the units", ["tab:Items", "^Bread"]],
  ["Count stock", ["tab:Items", "^Count stock$"]],
  ["the starter list, the categories", ["tab:Items", "Add from starter list$", "^More categories$"]],
  ["Sell, Items and Amount", ["tab:Sell"]],
  ["Sell by amount", ["sell:amount"]],
  ["Review and pay, the payment tiles", ["sell:amount", "^5$", "^Next · "]],
  ["When will they pay", LITTLE.slice(0, -1)],
  ["A little at a time, How often and First payment", LITTLE],
  ["A little at a time, First payment today", [...LITTLE, "type:2", "^Today$"]],
  ["A little at a time, Every 2 weeks", [...LITTLE, "^Every 2 weeks$"]],
  ["A little at a time, Every month", [...LITTLE, "^Every month$"]],
  ["Settings", ["menu:open", "^Settings$"]],
  ["Set-up, how do you want to sell", ["^With items"], "fresh"],
  ["Set-up, More categories", ["^With items", "^Continue$", "^More categories$"], "fresh"]
];
test("a corner tick never covers the words of its chip or tile at 340 and 360px (point 13)", { skip, timeout: 600_000 }, async () => {
  const covered = [], checked = [];
  // Set-up is opened without the app's own start, as in the other tests of it.
  const visit = (fresh) => async (app) => {
    for (const [width, height] of [[340, 667], [360, 740]]) for (const [name, steps] of TICK_SCREENS.filter((screen) => Boolean(screen[2]) === fresh)) {
      await (fresh ? app.open("fresh", width, height) : open(app, "owner", width, height));
      await app.steps(steps);
      if (name === "Count stock") {
        // Fewer than the app has: the reasons.
        await is(app, `(() => { const field = document.querySelector("[data-count-row] input"); field?.focus(); return !!field; })()`, "a count");
        await app.type("3");
      }
      await sleep(400);
      if (steps === LITTLE) await shoot(app, `a-little-at-a-time-${width}`);
      const ticks = await app.evaluate(TICKS);
      if (!ticks.length) covered.push(`${name} at ${width}px: no chip or tile to check`);
      checked.push(`${width} ${name}: ${ticks.map((one) => `${one.name} (${one.lines}, ${one.height}, ${one.room})`).join("; ")}`);
      covered.push(...ticks.filter((one) => one.covers).map((one) => `${name} at ${width}px: ${one.name}`));
    }
  };
  await inShops(visit(false));
  await withEdgeApp({ seeds, env: ENV }, visit(true));
  if (process.env.S3_TICKS) writeFileSync(process.env.S3_TICKS, checked.join("\n"));
  assert.deepEqual(covered, []);
});

// words: where the seen first name is drawn (its text, not its box); lines: how many it takes.
const ACCOUNT = `(() => {
  const block = document.querySelector("[data-side-nav] [data-menu-account]");
  const place = (r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height });
  const name = block.querySelector("[data-menu-account-name]"), out = block.querySelector("[data-menu-account-action=sign-out]");
  const range = document.createRange();
  range.selectNodeContents(name.firstChild);
  return {
    seen: [...name.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent).join(""), all: name.textContent,
    lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size, words: place(range.getBoundingClientRect()),
    role: place(block.querySelector("[data-menu-account-role]").getBoundingClientRect()), out: place(out.getBoundingClientRect()), outText: out.textContent.trim(), icon: !!out.querySelector("svg"),
    block: place(block.getBoundingClientRect()), window: innerHeight
  };
})()`;
test("the sidebar at 1280x720: the first name and the role, and Sign out on their row; a screen reader gets the full name (point 9)", { skip, timeout: 300_000 }, async () => {
  await inShops(async (app) => {
    for (const [seed, first, full, picture] of [["owner", "Ama", "Ama Mensah", "short"], ["longName", "Christabella", "Christabella Mensah", "long"], ["veryLongName", "Christabellakonaduyiadomwaa", "Christabellakonaduyiadomwaa Mensah", "very-long"]]) {
      await open(app, seed, 1280, 720);
      await is(app, `document.querySelector("[data-side-nav] [data-menu-account-name]")`, "the account");
      await sleep(300);
      await shoot(app, `sidebar-${picture}-name-1280x720`);
      const s = await app.evaluate(ACCOUNT);
      assert.deepEqual([s.seen, s.all], [first, full], `${first}: seen, and in full for a screen reader`);
      const { nodes } = await app.send("Accessibility.getFullAXTree");
      const spoken = nodes.filter((node) => node.role?.value === "StaticText").map((node) => node.name.value.trim()).join(" ");
      assert.ok(spoken.includes(full), `${full} is read out (${spoken.slice(-200)})`);
      assert.deepEqual([s.outText, s.icon], ["Sign out", true]);
      assert.ok(s.out.top < s.role.bottom && s.out.bottom > s.words.top && Math.abs((s.out.top + s.out.bottom) / 2 - (s.words.top + s.role.bottom) / 2) <= 4, `${first}: on one row (${JSON.stringify(s)})`);
      assert.ok(Math.abs(s.out.height - 48) < 0.5 && s.out.top >= 0 && s.out.bottom <= s.window, `${first}: Sign out is 48px and in the window (${JSON.stringify(s.out)})`);
      assert.ok(s.words.right <= s.out.left && s.out.right <= s.block.right + 0.5 && s.words.left >= s.block.left, `${first}: the name does not touch Sign out (${JSON.stringify(s)})`);
      assert.equal(s.lines > 1, seed === "veryLongName", `${first}: on one line, only a very long one wraps (${s.lines})`);
      if (seed !== "owner") continue;
      await app.click("^Sign out$");
      await is(app, `document.querySelector('[role="dialog"], [role="alertdialog"]')`, "the question of Sign out");
    }
  });
});
