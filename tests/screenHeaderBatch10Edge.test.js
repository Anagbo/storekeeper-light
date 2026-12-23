import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.screen_hierarchy, roll-out batch 10, in real Edge at 340, 800 and 1280: Other dates, Profit details,
// the supplier Pay sheet and the starter list dialog use the shared SheetHeader (title left, h2, 20px; a 48px Close at
// the right with an accessible name and no word); Remove this item? is a card title with no Close. Then the batch 9
// sheets that had no Edge run: Who is selling, Seller PIN, Sign out, the large-amount question and Pay for my plan.
// HEADER_SHOTS_DIR=<folder> saves pictures at 340 (HEADER_SHOTS_NAME names the set).
const skip = !browser && "no browser";
const SHOTS = process.env.HEADER_SHOTS_DIR;
const phone = (width) => width < 768;

const SEEDS = {
  main: `await setPreference("posSetupCompleted", true);
  const bread = await createProduct({ name: "Bread", pricePesewas: 500, costPricePesewas: 300 });
  const sugar = await createProduct({ name: "Sugar", pricePesewas: 98765400 });
  await recordCashSale({ amountPesewas: 1000, saleItems: [{ productId: bread.id, name: "Bread", quantityMilli: 2000, unit: "piece", unitPricePesewas: 500 }] });
  await recordCashSale({ amountPesewas: 98765400, saleItems: [{ productId: sugar.id, name: "Sugar", quantityMilli: 1000, unit: "piece", unitPricePesewas: 98765400 }] });
  await recordExpense({ amountPesewas: 1000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Kofi Wholesale" }, paidWith: "cash", now: Date.now() - 60000 });`,
  shared: `
  const shopId = await openFreshShop();
  await setPreference("posSetupCompleted", true);
  const { appDb } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "sp-1", role: "salesperson", shopIds: [shopId], phone: "+233244123456", name: "Shop phone" });
  await rememberShopAccounts([shopId], { userId: "sp-1", role: "salesperson" }, { replace: true });
  await auth.setApiUrl("http://fake.test");
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? "" : JSON.stringify(body)) });
  auth.setAuthFetch(async (url) => {
    const path = new URL(url).pathname;
    if (path === "/v1/auth/refresh") return json(200, { accessToken: "a", refreshToken: "stub-refresh", accessExpiresAt: Date.now() + 900000, refreshExpiresAt: Date.now() + 86400000, userId: "sp-1", role: "salesperson", shopIds: [shopId] });
    return json(404, { error: "not_found" });
  });
  const { writeStoredSellers } = await import("./src/sync/sellerList.js");
  await writeStoredSellers(db, { shared: true, sellers: [
    { userId: "c3", name: "Kofi Boateng", pinSet: true, salt: "AQIDBAUGBwgJCgsMDQ4PEA==", hash: "Lxzb3W3RugthZCLfRdjrGHqveXcdTKUHQLmbZARY/+A=", pinVersion: 1, iterations: 20000 }
  ] });`,
  signOut: `
  sessionStorage.clear();
  localStorage.clear();
  const shopId = await openFreshShop();
  await setPreference("posSetupCompleted", true);
  const { getMeta, setShopIdentity } = await import("./src/db/meta.js");
  await getMeta();
  await setShopIdentity({ shopId, localOwnerActorId: "u-1" });
  const auth = await import("./src/sync/auth.js");
  auth.setAuthFetch(async (url) => {
    const login = url.endsWith("/auth/login");
    const reply = login ? { accessToken: "a", accessExpiresAt: Date.now() + 900000, refreshToken: "r", refreshExpiresAt: Date.now() + 9000000, userId: "u-1", name: "Akosua", role: "salesperson", limits: {}, planId: "pilot", shopIds: [shopId] } : { error: "unavailable" };
    return { ok: login, status: login ? 200 : 503, text: async () => JSON.stringify(reply) };
  });
  await auth.setApiUrl("http://localhost:8080");
  await auth.login({ phone: "0244123456", pin: "482913" });
  const { writeStoredSellers } = await import("./src/sync/sellerList.js");
  const { currentShopDatabase } = await import("./src/db/db.js");
  await writeStoredSellers(currentShopDatabase(), { shared: true, sellers: [{ userId: "u-9", name: "Kofi", pinSet: false }] });`,
  large: `await setPreference("posSetupCompleted", true);
  await setPreference("largeAmountLimitPesewas", 100);`,
  plan: `await setPreference("posSetupCompleted", true);`
};

// The topmost visible sheet header: the title, Close and where they sit.
const SHEET_HEADER = `(() => {
  const bar = [...document.querySelectorAll("[data-sheet-header]")].filter((el) => el.getClientRects().length > 0).at(-1);
  if (!bar) return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height }; };
  const title = bar.querySelector("h2");
  const close = bar.querySelector("button");
  const range = document.createRange();
  range.selectNodeContents(title);
  const rects = [...range.getClientRects()].filter((r) => r.width > 0);
  const style = getComputedStyle(title);
  return {
    words: title.textContent.trim(), size: parseFloat(style.fontSize), bar: box(bar), close: box(close), closeName: close.getAttribute("aria-label"),
    closeWords: close.textContent.trim(), textLeft: Math.min(...rects.map((r) => r.left)), textRight: Math.max(...rects.map((r) => r.right)),
    cut: title.scrollWidth > title.clientWidth + 1, overflow: document.documentElement.scrollWidth > innerWidth
  };
})()`;

// A confirmation question: the first visible card title in the open dialog, and whether the dialog has a Close.
const QUESTION = `(() => {
  const dialog = [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].filter((el) => el.getClientRects().length > 0).at(-1);
  const title = dialog?.querySelector("[data-card-title]");
  if (!title) return null;
  const range = document.createRange();
  range.selectNodeContents(title);
  const rects = [...range.getClientRects()].filter((r) => r.width > 0);
  const d = dialog.getBoundingClientRect();
  return {
    words: title.textContent.trim(), tag: title.tagName, size: parseFloat(getComputedStyle(title).fontSize),
    cut: title.scrollWidth > title.clientWidth + 1, overflow: document.documentElement.scrollWidth > innerWidth,
    inside: rects.every((r) => r.left >= d.left - 0.5 && r.right <= d.right + 0.5),
    hasClose: [...dialog.querySelectorAll("button")].some((b) => (b.getAttribute("aria-label") || "").trim() === "Close" && b.textContent.trim() === ""),
    sheetHeader: !!dialog.querySelector("[data-sheet-header]"), buttons: [...dialog.querySelectorAll("button")].map((b) => Math.round(b.getBoundingClientRect().height))
  };
})()`;

function checkSheetHeader(state, at, words, closeName = "Close") {
  assert.ok(state, `${at}: the shared SheetHeader`);
  assert.equal(state.words, words, `${at}: the same words`);
  assert.equal(state.size, 20, `${at}: the title is 20px`);
  assert.equal(state.closeName, closeName, `${at}: Close has its accessible name`);
  assert.equal(state.closeWords, "", `${at}: Close shows no word`);
  assert.ok(Math.abs(state.close.width - 48) <= 0.5 && Math.abs(state.close.height - 48) <= 0.5, `${at}: Close is a 48px box (${state.close.width} x ${state.close.height})`);
  assert.ok(state.bar.right - state.close.right <= 16.5 && state.close.right <= state.bar.right + 0.5, `${at}: Close at the right (${state.bar.right - state.close.right}px from the edge)`);
  assert.ok(state.textLeft - state.bar.left <= 16.5, `${at}: the title starts at the left (${state.textLeft - state.bar.left}px in)`);
  assert.ok(state.textRight <= state.close.left + 0.5, `${at}: the title stays left of Close`);
  assert.equal(state.cut, false, `${at}: the title is not cut off`);
  assert.equal(state.overflow, false, `${at}: nothing overflows`);
}

function checkQuestion(state, at, words) {
  assert.ok(state, `${at}: a card title in the open question`);
  assert.equal(state.words, words, `${at}: the same words`);
  assert.equal(state.tag, "H2", `${at}: an h2`);
  assert.equal(state.size, 18, `${at}: the question is the 18px card title`);
  assert.equal(state.hasClose, false, `${at}: no new Close`);
  assert.equal(state.sheetHeader, false, `${at}: no sheet header`);
  assert.equal(state.cut, false, `${at}: the question is not cut off`);
  assert.equal(state.inside, true, `${at}: the question sits inside the dialog`);
  assert.equal(state.overflow, false, `${at}: nothing overflows`);
  assert.ok(state.buttons.every((height) => height >= 48), `${at}: 48px buttons (${state.buttons})`);
}

const has = (app, selector) => app.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.getClientRects().length > 0)`);
const gone = (app, selector) => waitFor(async () => !(await has(app, selector)), `${selector} closed`);
const closeTop = (app) => app.evaluate(`(() => { const bar = [...document.querySelectorAll("[data-sheet-header]")].filter((el) => el.getClientRects().length > 0).at(-1); bar.querySelector("button").click(); return true; })()`);
const goTo = (app, width, page) => (phone(width) ? app.menuRow(page) : app.steps([`^${page}$`]));
const shoot = async (app, name) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, "base64"));
};

test("batch 10 at 340, 800 and 1280: Other dates, Profit details, Pay and the starter list use the shared SheetHeader; Remove this item? is a card title", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [800, 1000], [1280, 800]]) {
      const at = `${width}px`;
      await app.open("main", width, height);
      await goTo(app, width, "My money");
      await waitFor(() => has(app, "[data-other-dates]"), `${at}: My money`);
      await app.click("^Other dates$");
      await waitFor(() => has(app, "[data-other-dates-sheet]"), `${at}: Other dates`);
      await sleep(300);
      checkSheetHeader(await app.evaluate(SHEET_HEADER), `${at} Other dates`, "Other dates");
      if (width === 340) await shoot(app, "batch10-other-dates-340-after");
      await closeTop(app);
      await gone(app, "[data-other-dates-sheet]");

      await waitFor(() => has(app, "[data-profit-counts]"), `${at}: the Profit counts line`);
      await app.click("^Profit counts ");
      await waitFor(() => has(app, "[data-profit-details-sheet]"), `${at}: Profit details`);
      await sleep(300);
      checkSheetHeader(await app.evaluate(SHEET_HEADER), `${at} Profit details`, "Profit details");
      if (width === 340) await shoot(app, "batch10-profit-details-340-after");
      await closeTop(app);
      await gone(app, "[data-profit-details-sheet]");

      await app.open("main", width, height);
      await app.tab("Money");
      await app.click("See list|^You owe");
      await waitFor(() => has(app, "[data-supplier]"), `${at}: You owe suppliers`);
      await app.click("^Pay ");
      await waitFor(() => has(app, "[data-sheet-header]"), `${at}: the Pay sheet`);
      await sleep(300);
      checkSheetHeader(await app.evaluate(SHEET_HEADER), `${at} Pay`, "Pay Kofi Wholesale");
      if (width === 340) await shoot(app, "batch10-pay-supplier-340-after");
      await closeTop(app);
      await gone(app, "[data-sheet-header]");

      await app.open("main", width, height);
      await app.tab("Items");
      await app.click("Bread");
      await waitFor(() => has(app, "form button"), `${at}: Edit item`);
      await app.click("^Delete item$");
      await waitFor(() => has(app, "[data-card-title]"), `${at}: Remove this item?`);
      await sleep(300);
      checkQuestion(await app.evaluate(QUESTION), `${at} Delete`, "Delete Bread?");
      if (width === 340) await shoot(app, "batch10-delete-item-340-after");

      if (!phone(width)) {
        await app.open("main", width, height);
        await app.tab("Items");
        await app.click("Add from starter list$");
        await waitFor(() => has(app, "[data-wide-dialog] [data-sheet-header]"), `${at}: the starter list dialog`);
        await sleep(300);
        checkSheetHeader(await app.evaluate(SHEET_HEADER), `${at} starter list`, "Add from starter list");
      }
    }
  });
});

// Pictures only: run on the base branch with HEADER_SHOTS_NAME=before for the "before" set (no checks, 340 only).
test("pictures of the batch 10 sheets at 340 (set HEADER_SHOTS_NAME=before on the base branch)", { skip: skip || (!SHOTS && "no HEADER_SHOTS_DIR"), timeout: 600_000 }, async () => {
  const name = process.env.HEADER_SHOTS_NAME ?? "after";
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("main", 340, 740);
    await goTo(app, 340, "My money");
    await waitFor(() => has(app, "[data-other-dates]"), "My money");
    await app.click("^Other dates$");
    await waitFor(() => has(app, "[data-other-dates-sheet]"), "Other dates");
    await sleep(300);
    await shoot(app, `batch10-other-dates-340-${name}`);
    await app.open("main", 340, 740);
    await goTo(app, 340, "My money");
    await waitFor(() => has(app, "[data-profit-counts]"), "the Profit counts line");
    await app.click("^Profit counts ");
    await waitFor(() => has(app, "[data-profit-details-sheet]"), "Profit details");
    await sleep(300);
    await shoot(app, `batch10-profit-details-340-${name}`);
    await app.open("main", 340, 740);
    await app.tab("Money");
    await app.click("See list|^You owe");
    await waitFor(() => has(app, "[data-supplier]"), "You owe suppliers");
    await app.click("^Pay ");
    await waitFor(() => has(app, "[aria-labelledby=supplier-payment-title]"), "the Pay sheet");
    await sleep(300);
    await shoot(app, `batch10-pay-supplier-340-${name}`);
    await app.open("main", 340, 740);
    await app.tab("Items");
    await app.click("Bread");
    await waitFor(() => has(app, "form button"), "Edit item");
    await app.click("^Delete item$");
    await waitFor(() => has(app, "[data-delete-item-block]"), "Delete Bread?");
    await sleep(300);
    await shoot(app, `batch10-delete-item-340-${name}`);
  });
});

// Pictures only (not committed): the batch 9 sheets that were not drawn when batch 9 ran. Menu, Your shops and Review
// and pay (phone sheet) are checked in screenHeaderBatch9Edge; This sale and the leave question are only drawn here.
test("pictures of the batch 9 Menu, Your shops, This sale, Review and pay and the leave question at 340", { skip: skip || (!SHOTS && "no HEADER_SHOTS_DIR"), timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { ...SEEDS, ownerTwo: `
  const shopId = await openFreshShop();
  const shops = await import("./src/db/shops.js");
  await shops.saveShopName("Kejetia shop");
  const other = await shops.createShop("Adum shop");
  await rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "owner" }, { replace: true });
  await setPreference("posSetupCompleted", true);` }, env: ENV }, async (app) => {
    await app.open("ownerTwo", 340, 740);
    await app.openMenu();
    await waitFor(() => has(app, "[data-account-sheet]"), "the Menu sheet");
    await sleep(300);
    await shoot(app, "batch9-menu-340-after");
    await app.evaluate(`document.querySelector('button[data-account-row="shop"]').click(), true`);
    await waitFor(() => has(app, "[data-shop-switcher]"), "Your shops");
    await sleep(300);
    await shoot(app, "batch9-your-shops-340-after");
    await app.open("ownerTwo", 340, 740);
    await app.steps(["sell:amount", "^5$", "^Next · "]);
    await waitFor(() => has(app, "[data-charge-sheet]"), "Review and pay");
    await sleep(300);
    await shoot(app, "batch9-review-and-pay-340-after");
    await app.open("main", 340, 740);
    await app.toSell();
    await app.click("(Add items|With items|items)");
    await app.steps(["^Bread", "^Add 1"]);
    await app.click("^Show this sale$");
    await waitFor(() => has(app, "[data-sale-sheet]"), "This sale");
    await sleep(300);
    await shoot(app, "batch9-this-sale-340-after");
    await app.open("main", 340, 740);
    await app.steps(["tab:Items", "^Sugar"]);
    await waitFor(() => app.evaluate(`(() => { const field = document.querySelector('input[maxlength="80"]'); if (!field || !field.offsetParent) return false; field.focus(); field.select(); return true; })()`), "the item name field");
    await app.type("Sugar 2");
    await app.evaluate("history.back()");
    await waitFor(() => has(app, "[aria-labelledby=leave-draft-question]"), "the leave question");
    await sleep(300);
    await shoot(app, "batch9-leave-draft-340-after");
  });
});

test("batch 9 sheets without an Edge run, at 340, 800 and 1280: Who is selling, Seller PIN, Sign out, the large-amount question, Pay for my plan", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [800, 1000], [1280, 800]]) {
      const at = `${width}px`;
      await app.open("shared", width, height);
      await app.toSell();
      await app.steps(["^1$", "^2$", "^Next · "]);
      await waitFor(() => has(app, "[data-who-is-selling]"), `${at}: Who is selling`);
      await sleep(300);
      checkSheetHeader(await app.evaluate(SHEET_HEADER), `${at} Who is selling`, "Who is selling?");
      if (width === 340) await shoot(app, "batch9-who-is-selling-340-after");
      await app.click("^Kofi Boateng$");
      await waitFor(() => has(app, "[data-seller-pin-use]"), `${at}: Seller PIN`);
      await sleep(300);
      const pin = await app.evaluate(SHEET_HEADER);
      assert.ok(pin, `${at}: Seller PIN draws the shared SheetHeader`);
      assert.equal(pin.closeName, "Close", `${at}: the Seller PIN dismiss is named Close (sweep_30b U22, was Back)`);
      assert.equal(pin.overflow, false, `${at}: nothing overflows`);
      if (width === 340) await shoot(app, "batch9-seller-pin-340-after");

      await app.open("signOut", width, height);
      await waitFor(() => has(app, "[data-account-button], [data-menu-account]"), `${at}: the app`);
      if (phone(width)) await app.openMenu();
      await app.click("^Settings");
      await waitFor(() => has(app, "[data-settings-account] button"), `${at}: Settings`);
      await app.click("^Sign out$");
      await waitFor(() => has(app, "[data-sign-out-shared]"), `${at}: Sign out?`);
      await sleep(300);
      checkQuestion(await app.evaluate(QUESTION), `${at} Sign out`, "Sign out Akosua?");
      if (width === 340) await shoot(app, "batch9-sign-out-340-after");

      await app.open("large", width, height);
      await app.steps(["sell:amount", "^5$", "^Next · "]);
      // Review and pay is a sheet on the phone and a page on wide: Done is on both.
      await sleep(400);
      await app.click("^Done$");
      await waitFor(() => has(app, "#large-amount-title"), `${at}: the large-amount question`);
      await sleep(300);
      checkQuestion(await app.evaluate(QUESTION), `${at} Large amount`, "Large amount");
      if (width === 340) await shoot(app, "batch9-large-amount-340-after");

      await app.open("plan", width, height);
      await app.steps([...(phone(width) ? ["menu:open", "^Settings"] : ["^Settings"]), "^My plan", "^Pay now"]);
      // On the phone Pay for my plan is a page with the centred header (batch 6); on wide it is a dialog.
      await waitFor(() => has(app, phone(width) ? "main [data-header-bar]" : "#plan-pay-title"), `${at}: Pay for my plan`);
      await sleep(300);
      if (!phone(width)) checkSheetHeader(await app.evaluate(SHEET_HEADER), `${at} Pay for my plan`, "Pay for my plan");
      if (width === 340) await shoot(app, "batch9-pay-for-my-plan-340-after");
    }
  });
});
