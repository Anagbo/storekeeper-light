import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Where Sell opens (rules_global.sell_items_first 2 and wide_v2 “SELL OPENS BY THE SELLING CHOICE”), in real Edge through
// the app's own start, at 360 and 1280, from every way into Sell, the first time after the start and again. Every mode
// Sell was ever drawn in is recorded from the tap on: the other mode, however short, is a fault.
// SELL_MAP=1 prints the table: the entry point, the visit, every state with its ms after the tap, the mode it ends in.
const WIDTHS = [[360, 740], [1280, 800]];
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const PIN = "4821";

const RICE = `await createProduct({ name: "Rice", pricePesewas: 500 });`;
const choice = (value) => `await setPreference("sellMode", "${value}");`;
const shop = (...lines) => `const shopId = await openFreshShop();\n${lines.join("\n")}`;
const RULE = `await db.shop.update(shopId, { requireItems: true });`;
const seeds = {
  noChoice: shop(RICE),
  withItems: shop(RICE, choice("items")),
  numbers: shop(RICE, choice("numbers")),
  noItem: shop(),
  noItemWithItems: shop(choice("items")),
  unpriced: shop(`await createProduct({ name: "Rice" });`),
  // “Salespersons must add items” with Just numbers: the salesperson still opens Items, the owner the keypad.
  rule: shop(RICE, choice("numbers"), RULE, `await becomeRole(shopId, "salesperson");`),
  ruleOwner: shop(RICE, choice("numbers"), RULE, `await becomeRole(shopId, "owner");`),
  lock: shop(RICE, `
    const { appDb } = await import("./src/db/appDb.js");
    await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama" });
    await rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
    await (await import("./src/sync/auth.js")).loadAuth();`),
  // Kejetia has an item, Adum has none.
  twoShops: shop(RICE, `
    const shops = await import("./src/db/shops.js");
    await shops.saveShopName("Kejetia shop");
    const other = await shops.createShop("Adum shop");
    await rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "owner" }, { replace: true });
    await shops.openShop(other.id);
    await setPreference("posSetupCompleted", true);
    await shops.openShop(shopId);`),
  // Opens on Sign in; the server signs in a salesperson of this shop.
  signIn: `sessionStorage.clear();\n${shop(RICE, `
    const { getMeta, setShopIdentity } = await import("./src/db/meta.js");
    await getMeta();
    await setShopIdentity({ shopId, localOwnerActorId: "u-1" });
    const auth = await import("./src/sync/auth.js");
    auth.setAuthFetch(async (url) => {
      const login = url.endsWith("/auth/login");
      const reply = login ? { accessToken: "a", accessExpiresAt: Date.now() + 900000, refreshToken: "r", refreshExpiresAt: Date.now() + 9000000, userId: "u-1", name: "Kofi", role: "salesperson", capabilities: ["sell", "view_today"], limits: {}, planId: "pilot", shopIds: [shopId] } : { error: "unavailable" };
      return { ok: login, status: login ? 200 : 503, text: async () => JSON.stringify(reply) };
    });
    await auth.setApiUrl("http://localhost:8080");
    (await import("./src/sync/signInFlow.js")).setStartRoute("SignIn");`)}`
};

// Every state drawn since the last tap (or since the page was loaded): items (20, D9), amount (15), loading, other page.
// What is drawn inert under the Review and pay sheet is not Sell opening.
const WATCH = `
  const live = (selector) => [...document.querySelectorAll(selector)].filter((el) => !el.closest("[inert]"));
  const mode = () => {
    const main = document.querySelector("main");
    if (!main) return null;
    if (live("[data-sell-items-wide]").length || live("main h1").some((el) => el.textContent === "Sell with items")) return "items";
    if (live('[role="radio"][aria-label="Sell by amount"][aria-checked="true"]').length) return "amount";
    return /^Loading/.test(main.textContent.trim()) ? "loading" : "other page";
  };
  let from = 0;
  let changed = 0;
  let now = null;
  let states = [];
  window.__mark = () => { from = changed = performance.now(); states = []; return true; };
  window.__settled = () => ((now === "items" || now === "amount") && performance.now() - changed > 400 ? { states, settled: now } : null);
  window.__mode = () => now;
  window.__choice = async () => (await db.shop.toArray()).map((record) => record.sellMode ?? null);
  // Every sale saved: its total, then its lines.
  window.__sales = async () => (await db.transactions.toArray()).filter((record) => record.type === "sale")
    .map((sale) => [sale.amountPesewas, ...JSON.parse(sale.items_json).map((line) => line.name + " " + line.unitPricePesewas)]);
  window.__ownerLock = await import("./src/sync/ownerLock.js");
  // Every choice the Settings row was drawn with since the page was loaded: the chips that are pressed.
  window.__rows = [];
  // The rows of every setup card drawn on Home since then.
  window.__cards = [];
  document.addEventListener("click", window.__mark, true);
  new MutationObserver(() => {
    const row = document.querySelector("[data-sell-choice]");
    const chosen = row && [...row.querySelectorAll('[aria-pressed="true"]')].map((chip) => chip.dataset.sellChoiceValue).join("+");
    if (row && window.__rows.at(-1) !== chosen) window.__rows.push(chosen);
    const card = document.querySelector("[data-setup-card]");
    const inCard = card && [...card.querySelectorAll("[data-setup-row]")].map((line) => line.dataset.setupRow).join(", ");
    if (card && window.__cards.at(-1) !== inCard) window.__cards.push(inCard);
    const next = mode();
    if (next === now || next === null) return;
    now = next;
    changed = performance.now();
    states.push([next, Math.round(changed - from)]);
  }).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
`;

function steps(app, width, rows) {
  const wide = width >= 768;
  const is = (expression, what) => waitFor(() => app.evaluate(expression).catch(() => false), `${width}px: ${what}`);
  const press = (selector) => is(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((b) => b.getClientRects().length && !b.disabled && !b.closest("[inert]")); if (!el) return false; el.click(); return true; })()`, selector);
  const self = {
    wide, is, press,
    // Sell has settled: the states since the tap, and the mode the rule asks for.
    async opens(entry, visit, want) {
      const seen = await is("window.__settled?.()", `${entry}, ${visit}: Sell`);
      rows.push({ width, entry, visit, want, ...seen });
    },
    slot: (route) => press(wide ? `[data-side-row="${route}"]` : `[data-tab="${route}"]`),
    async page(route) {
      if (route === "SettingsProfitTools" && !wide) {
        await app.openMenu();
        await app.click("^Settings");
      } else await self.slot(route);
      await is(`window.__mode() === "other page"`, route);
    },
    async start(seed, want) {
      await app.open(seed, width, width === 360 ? 740 : 800);
      if (want) await self.opens(`${seed}: the app starts`, "first", want);
    },
    async addRice() {
      await press('[data-item-tile="Rice"]');
      await is(`!!document.querySelector('[data-item-tile="Rice"] [data-count-badge]')`, "Rice in the sale");
    },
    // From Sell on Items; amount: what Next says on the phone (a regex source).
    async pay(amount = "") {
      if (!wide) await app.click(`^Next · .*${amount}$`);
      await app.click("^Cash$");
      await app.click("^Done$");
    },
    async cashSale() {
      await self.addRice();
      await self.pay();
    },
    async choose(value) {
      await self.page("SettingsProfitTools");
      await press(`[data-sell-choice-value="${value}"]`);
      await is(`window.__choice().then((saved) => saved.includes("${value}"))`, `${value} saved`);
      // From Settings the phone has no bar: Back, then another page.
      if (!wide) await app.click("^Back$");
      if (!wide) await self.page("Home");
    }
  };
  return self;
}

const other = { items: "amount", amount: "items" };
const line = (row) => `${row.width} | ${row.entry} | ${row.visit} | ${row.states.map(([mode, ms]) => `${mode} ${ms}`).join(", ") || "no change"} | ${row.settled}`;
function check(rows) {
  assert.ok(rows.length > 0);
  const wrong = rows.filter((row) => row.settled !== row.want || row.states.some(([mode]) => mode === other[row.want]));
  assert.deepEqual(wrong.map((row) => `${line(row)} (${row.want} wanted)`), []);
}

function sellTest(name, run) {
  for (const [width] of WIDTHS) {
    test(`${width}px: ${name}`, { skip: SKIP, timeout: 600_000 }, async () => {
      const rows = [];
      await withEdgeApp({ seeds, env: ENV, startUp: true, eachLoad: WATCH }, async (app) => {
        try {
          await run(app, steps(app, width, rows));
        } finally {
          if (process.env.SELL_MAP) console.log(rows.map(line).join("\n"));
        }
      });
      check(rows);
    });
  }
}

// wide_v2 “AFTER THE SELL CHECK”: with nothing saved the Settings row shows what Sell really does, in every state drawn,
// and showing it saves nothing. A tap saves, on the choice already shown too.
sellTest("nothing saved: the Settings row shows where Sell opens, and saves only on a tap", async (app, on) => {
  for (const [seed, opens, shown] of [["noChoice", "items", "items"], ["noItem", "amount", "numbers"]]) {
    await on.start(seed, opens);
    for (const visit of ["first", "again"]) {
      await on.page("SettingsProfitTools");
      await on.is(`!!document.querySelector("[data-sell-choice]")`, `${seed}: the row`);
      await sleep(400);
      assert.deepEqual(await app.evaluate("window.__rows"), [shown], `${seed}, ${visit}: every choice drawn`);
      assert.deepEqual(await app.evaluate("window.__choice()"), [null], `${seed}, ${visit}: nothing saved by looking`);
      if (visit === "first") {
        if (!on.wide) await app.click("^Back$");
        await on.page("MyItems");
      }
    }
    await on.press(`[data-sell-choice-value="${shown}"]`);
    await on.is(`window.__choice().then((saved) => saved.includes("${shown}"))`, `${seed}: saved by the tap`);
    assert.deepEqual(await app.evaluate("window.__rows"), [shown], `${seed}: the same choice after the tap`);
  }
});

// sell_items_first 7 and wide_v2 “AFTER THE SELL CHECK”: an amount typed on the keypad is in the sale when Sell opens on
// Items again, as the Other amount line, counted once. Read from the sale the phone saved.
sellTest("an amount typed on the keypad, another page, then Sell on Items: the sale records it once", async (app, on) => {
  const sales = () => app.evaluate("window.__sales()");
  async function typeAndLeave() {
    await on.start("noChoice", "items");
    await on.press('[role="radio"][aria-label="Sell by amount"]');
    await app.click("^2$");
    await app.click("^5$");
    await on.page("MyItems");
    await on.slot("Sell");
    await on.opens("Sell from Items, 25.00 typed before", "first", "items");
  }
  // With an item added after it.
  await typeAndLeave();
  await on.cashSale();
  await on.is("window.__sales().then((sales) => sales.length === 1)", "the sale saved");
  assert.deepEqual(await sales(), [[3000, "Other amount 2500", "Rice 500"]], "25.00 and the Rice");
  // Alone, after two trips away: still once.
  await typeAndLeave();
  await on.page("PeopleWhoOweYou");
  await on.slot("Sell");
  await on.opens("Sell from Owed, 25.00 typed before", "again", "items");
  await on.pay("25\\.00");
  await on.is("window.__sales().then((sales) => sales.length === 1)", "the sale saved");
  // An amount with no item is saved without lines, as from the keypad (useItemsSaleSave.js).
  assert.deepEqual(await sales(), [[2500]], "25.00 alone");
  // Back on the keypad from Items: the same 25.00, not added to itself.
  await typeAndLeave();
  await on.press('[role="radio"][aria-label="Sell by amount"]');
  await app.click("^Next · .*[^0-9]25\\.00$");
  await app.click("^Cash$");
  await app.click("^Done$");
  await on.is("window.__sales().then((sales) => sales.length === 1)", "the sale saved");
  assert.deepEqual(await sales(), [[2500]], "25.00 from the keypad");
});

// The setup card on Home has the same answer as Sell and the Settings row, in every state drawn.
sellTest("nothing saved: the setup card on Home has its item rows when Sell opens on Items", async (app, on) => {
  for (const [seed, opens, rows] of [["noChoice", "items", "items, momo, connect"], ["unpriced", "items", "items, prices, momo, connect"], ["noItem", "amount", "momo, connect"]]) {
    await on.start(seed, opens);
    for (const visit of ["first", "again"]) {
      await on.page("Home");
      await on.is(`!!document.querySelector("[data-setup-card]")`, `${seed}: the card`);
      await sleep(400);
      assert.deepEqual(await app.evaluate("window.__cards"), [rows], `${seed}, ${visit}: every card drawn`);
      await on.page("MyItems");
    }
    assert.deepEqual(await app.evaluate("window.__choice()"), [null], `${seed}: nothing saved`);
  }
});

// Other amount taken out on Items is gone from the keypad too: it never comes back into the sale.
sellTest("Other amount taken out on Items: the keypad is empty and the sale never counts it again", async (app, on) => {
  await on.start("noChoice", "items");
  await on.press('[role="radio"][aria-label="Sell by amount"]');
  await app.click("^2$");
  await app.click("^5$");
  await on.press('[role="radio"]:not([aria-label="Sell by amount"])');
  await on.addRice();
  if (!on.wide) await app.click("^Show this sale$");
  await app.click("^Remove Other amount$");
  if (!on.wide) await app.click("^Close$");
  await on.press('[role="radio"][aria-label="Sell by amount"]');
  await on.is(`window.__mode() === "amount"`, "the keypad");
  const keypad = await app.evaluate(`document.querySelector("main output").textContent`);
  await on.press('[role="radio"]:not([aria-label="Sell by amount"])');
  await on.is(`window.__mode() === "items"`, "Items again");
  await on.pay();
  await on.is("window.__sales().then((sales) => sales.length === 1)", "the sale saved");
  assert.deepEqual({ keypad, sales: await app.evaluate("window.__sales()") }, { keypad: "₵0.00", sales: [[500, "Rice 500"]] });
});

// The pages with a Sell row or slot to tap.
const pages = (wide) => (wide ? ["Home", "MyItems", "PeopleWhoOweYou", "TodaysTransactions", "MyMoney", "SettingsProfitTools"] : ["Home", "MyItems", "PeopleWhoOweYou", "MyMoney"]);

sellTest("a shop with an item opens Sell on Items from every page, the first time and again", async (app, on) => {
  for (const page of pages(on.wide)) {
    await on.start("noChoice", page === "Home" ? "items" : null);
    if (page !== "Home") await on.is("window.__settled?.()", "the start");
    for (const visit of ["first", "again"]) {
      await on.page(page);
      await on.slot("Sell");
      await on.opens(`${on.wide ? "sidebar" : "bottom bar"}, from ${page}`, visit, "items");
    }
  }
  await app.reload();
  await on.opens("the app loaded again", "first", "items");
  for (const visit of ["first", "again"]) {
    await on.page("Home");
    await on.press("[data-home-sell]");
    await on.opens("Home’s Sell button", visit, "items");
  }
});

sellTest("after a sale, an undone sale, a sign-in, the lock and a shop switch", async (app, on) => {
  await on.start("noChoice", "items");
  for (const visit of ["first", "again"]) {
    if (on.wide) {
      await on.cashSale();
      await app.click("^New sale");
      await on.opens("New sale on Sale recorded", visit, "items");
      await on.cashSale();
      await app.click("^Done$");
      await on.opens("Done on Sale recorded", visit, "items");
      await on.cashSale();
      await on.press("[data-sale-undo]");
      await on.is(`!!document.querySelector("[data-sale-undone]")`, "Undone");
      await app.click("^New sale");
      await on.opens("New sale after Undo", visit, "items");
    } else {
      await on.addRice();
      await app.click("^Next · ");
      await on.is(`!!document.querySelector("[data-charge-sheet]")`, "Review and pay");
      await app.click("^Close$"); // 55 is a sheet with an X and no Back (sheet_no_back)
      await on.opens("Back out of 55", visit, "items");
      await app.click("^Next · ");
      await app.click("^Cash$");
      await app.click("^Done$");
      await on.opens("Done on 55 (the strip)", visit, "items");
      await on.press("[data-sale-strip-details]");
      await app.click("^Done$");
      await on.opens("Done on Sale recorded (Details)", visit, "items");
      await on.press("[data-sale-undo]");
      await on.is(`!document.querySelector("[data-sale-strip]")`, "the strip gone");
      await on.opens("Undo on the strip", visit, "items");
    }
  }

  await on.start("signIn");
  for (const [selector, text] of [["input[type=tel]", "0244123456"], ["input[inputmode=numeric]", "482913"]]) {
    await on.is(`(() => { const field = document.querySelector("main ${selector}"); if (!field) return false; field.focus(); return true; })()`, selector);
    await app.type(text);
  }
  await app.click("^Sign in$");
  await on.opens("a salesperson signed in", "first", "items");
  await on.page("Home");
  await on.slot("Sell");
  await on.opens("a salesperson signed in, Sell from Home", "again", "items");

  await on.start("lock", "items");
  await on.page("MyMoney");
  await app.evaluate(`window.__mark(), window.__ownerLock.setLockPin("${PIN}").then(() => true)`);
  await on.opens("the phone locked", "first", "items");
  await on.page("MyItems");
  await app.evaluate(`window.__ownerLock.unlock("${PIN}").then(() => true)`);
  for (const visit of ["first", "again"]) {
    await on.slot("Sell");
    await on.opens("Sell from Items after the lock is opened", visit, "items");
    await on.page("MyItems");
  }

  await on.start("twoShops", "items");
  for (const [name, visit, want] of [["Adum shop", "first", "amount"], ["Kejetia shop", "first", "items"], ["Adum shop", "again", "amount"], ["Kejetia shop", "again", "items"]]) {
    if (!on.wide) await app.openMenu();
    await on.press(on.wide ? "[data-side-shop-block]" : 'button[data-account-row="shop"]');
    await app.click(`^${name}`);
    await on.opens(`switched to ${name}`, visit, want);
  }
});

sellTest("the selling choice, a shop with no item, and the salesperson who must add items", async (app, on) => {
  const cases = [["withItems", "items"], ["numbers", "amount"], ["noItem", "amount"], ["noItemWithItems", "amount"], ["unpriced", "items"], ["rule", "items"], ["ruleOwner", "amount"]];
  for (const [seed, want] of cases) {
    await on.start(seed, want);
    for (const visit of ["first", "again"]) {
      await on.page("MyItems");
      await on.slot("Sell");
      await on.opens(`${seed}: ${on.wide ? "sidebar" : "bottom bar"}, from MyItems`, visit, want);
    }
    for (const visit of ["first", "again"]) {
      await on.page("Home");
      await on.press("[data-home-sell]");
      await on.opens(`${seed}: Home’s Sell button`, visit, want);
    }
    await app.reload();
    await on.opens(`${seed}: the app loaded again`, "first", want);
  }
  // Changed in Settings: from the next opening on. With nothing saved yet, Just numbers is saved by its tap too.
  await on.start("noChoice", "items");
  for (const [value, want] of [["numbers", "amount"], ["items", "items"], ["numbers", "amount"]]) {
    await on.choose(value);
    await on.slot("Sell");
    await on.opens(`Settings changed to ${value}`, "first", want);
  }
});
