import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkDownload } from "./helpers/downloadButton.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS as LOOK_SEEDS } from "./helpers/lookChecks.js";
import { checkBar, readSell } from "./helpers/sellBar.js";

// rules_global.sweep_30b, the choices screen by screen (run S2), in real Edge: Sell and the sale strip, the phone
// screens, names on two lines, and the wide screens.
// SWEEP30B_S2_SHOTS_DIR=<folder> also writes the pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.SWEEP30B_S2_SHOTS_DIR ?? "";
const PHONE = [340, 667];
const PHONES = [PHONE, [360, 740]];
const LONG_NAME = "Golden Penny Premium Long Grain Perfumed Rice 25kg bag from Kumasi";

const SEEDS = {
  sell: `
    await setPreference("posSetupCompleted", true);
    await createProduct({ name: "Generator", pricePesewas: 123456700 });
    await createProduct({ name: ${JSON.stringify(LONG_NAME)}, pricePesewas: 45000 });
    for (const name of ["Bread", "Milo", "Soap", "Sugar"]) await createProduct({ name, pricePesewas: 500 });`,
  empty: `await setPreference("posSetupCompleted", true);`,
  // Excel and CSV are for the owner of the shop's account.
  owner: `
    const shopId = await openFreshShop();
    await becomeRole(shopId, "owner");
    await recordCashSale({ amountPesewas: 2000 });`,
  // 24 items (more than the setup card's 20), one with a long name and a long stock chip; two people who owe, one
  // with no phone number (+ Add contact) and a long name.
  shop: `
    await setPreference("posSetupCompleted", true);
    const counted = (name, unit, units, pricePesewas) => createProduct({ name, pricePesewas, costPricePesewas: 100, stock: { trackStock: true, unit, countedQuantityMilli: units * 1000 } });
    await counted("Bread", "piece", 115, 1500);
    await counted("Coca-Cola 500ml", "bottle", 159, 800);
    await counted("Cooking oil 1L", "bottle", 14, 3600);
    for (let n = 1; n <= 21; n += 1) await counted("Item " + String(n).padStart(2, "0"), "piece", 5, 500);
    const dueDate = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
    await recordCreditSale({ name: "Kwabena Asamoah-Boateng", phone: "", amountPesewas: 9000, dueDate, now: Date.now() - 86400000 });
    await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: 2700, dueDate, now: Date.now() - 86400000 });`
};
// The large-amount question is not part of these checks: its limit is set above the sale.
const SELL_ENV = { ...ENV, VITE_LARGE_AMOUNT_CONFIRM_PESEWAS: "1000000000" };

async function shoot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

// The box of the first drawn element of a selector, and whether its own words are cut.
const box = (app, selector) => app.evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((one) => one.getClientRects().length && !one.closest("[inert]"));
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, text: el.textContent.replace(/\\s+/g, " ").trim(), cut: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 };
})()`);
const noSidewaysScroll = async (app, at) => assert.equal(await app.evaluate("document.documentElement.scrollWidth > innerWidth"), false, `${at}: nothing scrolls sideways`);

async function addOne(app, name) {
  await app.click(`^${name}, `);
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-summary]")`), `${name} in the sale`);
}
async function cashSale(app) {
  await addOne(app, "Bread");
  await app.click("^Next · ");
  await app.click("^Cash$");
  await app.click("^Done$");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip]")`), "the strip");
  await sleep(300);
}

for (const [width, height] of PHONES) test(`Sell at ${width}px: a 7-figure total and the words beside it are whole, no tile name over two lines (points 11 and 23)`, { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: SELL_ENV }, async (app) => {
    await app.open("sell", width, height);
    await app.toSell();
    await app.allItems();
    await sleep(300);
    await shoot(app, `sell-tiles-${width}`);
    const names = await app.evaluate(`[...document.querySelectorAll("[data-tile-name]")].map((el) => ({ name: el.textContent, height: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight), cut: el.scrollHeight > el.clientHeight + 1 }))`);
    assert.equal(names.length, 6);
    for (const one of names) assert.ok(one.height <= one.line * 2 + 1, `"${one.name}" takes two lines at most (${one.height}px of ${one.line}px lines)`);
    assert.equal(names.find((one) => one.name === LONG_NAME).cut, true, "the long name ends in …");
    await addOne(app, "Generator");
    const s = await readSell(app);
    await shoot(app, `sell-big-total-${width}`);
    checkBar(s, `${width} big total`);
    assert.equal(s.next.text, "Next · ₵1,234,567.00");
    assert.equal(s.summary.text, "1 item in this sale");
    assert.equal(s.summary.cut, false, `the words are whole (${JSON.stringify(s.summary)})`);
  });
});

for (const [width, height] of PHONES) test(`the sale strip at ${width}px: Copy receipt after a failed receipt (point 13)`, { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: SELL_ENV }, async (app) => {
    await app.open("sell", width, height);
    await app.toSell();
    await cashSale(app);
    await app.evaluate(`(() => {
      window.__copied = [];
      Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.__copied.push(text); } }, configurable: true });
      window.open = () => { throw new Error("blocked"); };
      return true;
    })()`);
    await app.click("^Send receipt$");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip] [data-copy-receipt]")`), "Copy receipt on the strip");
    await sleep(200);
    await shoot(app, `strip-failed-${width}`);
    const copy = await box(app, "[data-sale-strip] [data-copy-receipt]");
    assert.equal(copy.text, "Copy receipt");
    assert.ok(!copy.cut && copy.height >= 48, `Copy receipt is whole (${JSON.stringify(copy)})`);
    assert.equal(await box(app, "[data-sale-strip] [data-send-receipt]"), null, "in the place of Send receipt");
    await noSidewaysScroll(app, "the strip");
    await app.click("^Copy receipt$");
    await waitFor(async () => (await box(app, "[data-sale-strip] [data-copy-receipt]"))?.text === "Copied", "Copied, in the same place");
    assert.match(await app.evaluate("window.__copied[0]"), /5\.00/, "the receipt is copied");
    assert.equal(await box(app, "[data-sale-strip] [role=alert]"), null, "the failed line is gone");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip] [data-send-receipt]")`), "Send receipt again");
  });
});

for (const [width, height] of PHONES) test(`the sale strip at ${width}px with receipts off: Undo and Details fill the width (point 15)`, { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: { ...SELL_ENV, VITE_ENABLE_POS_RECEIPTS: "false" } }, async (app) => {
    await app.open("sell", width, height);
    await app.toSell();
    await cashSale(app);
    await shoot(app, `strip-receipts-off-${width}`);
    const undo = await box(app, "[data-sale-undo]"), details = await box(app, "[data-sale-strip-details]");
    assert.ok(Math.abs(undo.left - 16) < 1 && Math.abs(details.right - (width - 16)) < 1 && details.left - undo.right <= 8.5, `the row is full (${undo.left} to ${undo.right}, ${details.left} to ${details.right})`);
    assert.ok(Math.abs(undo.width - details.width) < 1, `equal widths (${undo.width}, ${details.width})`);
  });
});

// The lines the words of an element take, and whether any of them are cut.
const words = (app, selector) => app.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.getClientRects().length && !el.closest("[inert]")).map((el) => {
  const range = document.createRange();
  range.selectNodeContents(el);
  return { text: el.textContent.trim(), lines: new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size, cut: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1 };
})`);
async function openItems(app, seed, width, height) {
  await app.open(seed, width, height);
  await app.tab("Items");
  await waitFor(() => app.evaluate(`[...document.querySelectorAll("main h1")].some((el) => el.textContent.trim() === "Items")`), `${width}: Items`);
  await sleep(400);
}

test("Items: names on two lines, never cut, and the wide list as tall as the window (points 32 and U30(6))", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [PHONE, [360, 740], [1024, 768], [1280, 720], [1280, 1080]]) {
      const at = `${width}x${height}`;
      await openItems(app, "shop", width, height);
      await shoot(app, `items-${at}`);
      const names = await words(app, "[data-item-name]");
      const cola = names.find((one) => one.text === "Coca-Cola 500ml");
      assert.ok(cola && !cola.cut && cola.lines <= 2, `${at}: Coca-Cola 500ml is whole (${JSON.stringify(cola)})`);
      assert.deepEqual(names.filter((one) => one.cut || one.lines > 2), [], `${at}: every name`);
      await noSidewaysScroll(app, at);
      if (width < 1024) continue;
      // The foot (Show more and the two buttons) ends where the pane ends, under the rows (items_page point 4, 29 Dec 2026).
      const rows = await box(app, "[data-items-rows]"), foot = await box(app, "[data-items-foot]"), pane = await box(app, "[data-items-detail]");
      assert.ok(Math.abs(foot.bottom - pane.bottom) <= 1 && rows.bottom <= foot.top, `${at}: the foot ends where the pane ends (${foot.bottom}, ${pane.bottom})`);
      assert.ok(await app.evaluate(`!!document.querySelector("[data-items-foot] [data-show-more]")`), `${at}: Show more in it`);
      if (height === 1080) {
        const last = await app.evaluate(`[...document.querySelectorAll("[data-item-row]")].at(-1).getBoundingClientRect().bottom`);
        assert.ok(names.length > 5 && last <= rows.bottom && rows.bottom - last < 100, `${at}: the ${names.length} rows fill the list (${last} of ${rows.bottom})`);
      }
    }
  });
});

test("wide item form at 1280x720: no line is cut where the fields scroll (point 49)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await openItems(app, "shop", 1280, 720);
    // 40 with an item, then 41.
    for (const [name, open] of [["edit-item", "^Bread"], ["new-item", "New item$"]]) {
      await app.click(open);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-items-pane-fields]")`), name);
      await sleep(300);
      await shoot(app, `${name}-1280x720`);
      const seen = await app.evaluate(`(() => {
        const area = document.querySelector("[data-items-pane-fields]");
        const bottom = area.getBoundingClientRect().bottom;
        const lines = [];
        const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          if (!walker.currentNode.textContent.trim() || walker.currentNode.parentElement.closest(".sr-only")) continue;
          const range = document.createRange();
          range.selectNodeContents(walker.currentNode);
          for (const r of range.getClientRects()) if (r.width > 0) lines.push({ text: walker.currentNode.textContent.trim().slice(0, 40), top: r.top, bottom: r.bottom });
        }
        return { bottom, cut: lines.filter((line) => line.top < bottom - 2 && line.bottom > bottom + 2), count: lines.find((line) => /^Count how many I have/.test(line.text)), under: innerHeight - document.querySelector("[data-items-pane]").getBoundingClientRect().bottom };
      })()`);
      assert.deepEqual(seen.cut, [], `${name}: no line of words is cut at ${seen.bottom}`);
      assert.ok(seen.count.bottom <= seen.bottom, `${name}: Count how many I have is in sight (${JSON.stringify(seen)})`);
      assert.ok(seen.under <= 24, `${name}: little is empty under the form (${seen.under})`);
    }
  });
});

for (const [width, height] of PHONES) test(`Owed at ${width}px: names beside an amount are whole, the Collect icons are one size, Show … the record on two lines (points 42, U30(4), U30(5))`, { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("shop", width, height);
    await app.tab("Owed");
    await waitFor(() => app.evaluate(`document.querySelectorAll("[data-owed-person]").length === 2`), "two people");
    await sleep(300);
    await shoot(app, `owed-${width}`);
    const icons = await app.evaluate(`[...document.querySelectorAll("[data-owed-person] button")].filter((b) => b.textContent.trim() === "Collect").map((b) => { const r = b.querySelector("svg").getBoundingClientRect(); return [r.width, r.height]; })`);
    assert.deepEqual(icons, [[22, 22], [22, 22]], "with and without + Add contact");
    await app.click("Add debt$");
    await waitFor(() => app.evaluate(`document.querySelectorAll("[data-person-name]").length === 2`), "Who owes you");
    await sleep(300);
    await shoot(app, `who-owes-you-${width}`);
    // PL-5b: a name too long for the picker row is cut with an ellipsis, on one line, never clipped from below.
    assert.deepEqual((await words(app, "[data-person-name]")).filter((one) => one.lines !== 1), [], "Who owes you: one line each");
    assert.equal(await app.evaluate(`[...document.querySelectorAll("[data-person-name]")].every((el) => getComputedStyle(el).textOverflow === "ellipsis" && el.scrollHeight <= el.clientHeight + 1)`), true, "Who owes you: cut with an ellipsis only");
    await app.tab("Owed");
    await app.click("^Kwabena");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-show-record]")`), "the person");
    await sleep(300);
    const [record] = await words(app, "[data-show-record] span");
    await app.evaluate(`document.querySelector("[data-show-record]").scrollIntoView({ block: "center" }), true`);
    await shoot(app, `show-the-record-${width}`);
    assert.equal(record.text, "Show Kwabena Asamoah-Boateng the record");
    assert.ok(!record.cut && record.lines === 2, `whole, on two lines (${JSON.stringify(record)})`);
    await noSidewaysScroll(app, "the person");
  });
});

for (const [width, height] of PHONES) test(`Payment received at ${width}px: Undo and WhatsApp with their seconds on one line each (point 19)`, { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("shop", width, height);
    await app.tab("Owed");
    await app.click("^Collect from Ama");
    await app.click("^Cash$");
    await app.click("^Received$");
    const counting = await waitFor(async () => {
      const found = (await app.measure()).controls.filter((one) => / · \d+s$/.test(one.text) && /^(Undo|WhatsApp)/.test(one.text));
      return found.length === 2 && found;
    }, "the two countdown buttons");
    await shoot(app, `payment-received-${width}`);
    for (const one of counting) assert.ok(one.lines === 1 && !one.overflow && one.height >= 48, `${one.text}: one line (${JSON.stringify(one)})`);
    await noSidewaysScroll(app, "28");
  });
});

test("My money and Items at 340 and 360px have no Back (point 22); one download button is on the title row at the right (phone_download)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const backs = `[...document.querySelectorAll("main button")].filter((b) => b.getClientRects().length && (b.getAttribute("aria-label") || b.textContent).trim() === "Back").length`;
    for (const [width, height] of PHONES) {
      await app.open("shop", width, height);
      for (const [tab, title] of [["Money", "My money"], ["Items", "Items"]]) {
        await app.tab(tab);
        await waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent.trim() === ${JSON.stringify(title)}`), `${width}: ${title}`);
        await sleep(300);
        if (tab === "Money") await shoot(app, `my-money-${width}`);
        assert.equal(await app.evaluate(backs), 0, `${width}: ${title} has no Back`);
      }
    }
    for (const [width, height] of PHONES) for (const [name, title] of [["what-sells", "What sells"], ["customers-and-sellers", "Customers and sellers"]]) {
      await app.open("owner", width, height);
      await app.tab("Money");
      await waitFor(() => app.evaluate(`(() => { const row = document.querySelector("[data-more-details-row]"); row?.click(); return !!row; })()`), "More details");
      await app.click(`^${title}$`);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-download]")`), `${title}: the download button`);
      await sleep(400);
      await shoot(app, `${name}-${width}`);
      const heading = await box(app, "[data-header-title]");
      assert.equal(heading.text, title);
      assert.equal(heading.cut, false, `${title}: the title is whole`);
      // rules_global.phone_download (24 Dec 2026) took the place of point 24: one button on the row of the title.
      await checkDownload(app, title, `${title}, ${width}px`);
      await noSidewaysScroll(app, title);
    }
  });
});

// The app's own start, with a signed-in owner of two shops and a record the server refused (Not sent). A page can be
// opened by its route, for one that no control opens in a test.
const SIGNED_IN = { refused: `localStorage.clear();
  const shopId = await openFreshShop();
  const { appDb } = await import("./src/db/appDb.js");
  const second = await (await import("./src/db/shops.js")).createShop("Adum shop");
  await createProduct({ name: "Bread", pricePesewas: 1500 });
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [shopId, second.id], phone: "+233244123456", name: "Ama Mensah" });
  await becomeRole(shopId, "owner");
  await (await import("./src/sync/connection.js")).rememberConnectedShops([shopId]);
  await (await import("./src/sync/auth.js")).setApiUrl("http://fake.test");
  sessionStorage.setItem("shops", JSON.stringify([shopId, second.id]));
  await db.outbox.clear();
  await db.syncRejected.add({ recordId: "sig-1", table: "signatures", reason: "conflict", at: Date.now() });` };
const EACH_LOAD = `
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, init) => {
    if (!String(url).startsWith("http://fake.test")) return realFetch(url, init);
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (!new URL(url).pathname.endsWith("/auth/refresh")) return json(404, { error: "not_found" });
    return json(200, { accessToken: "a", accessExpiresAt: Date.now() + 9e5, refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", name: "Ama Mensah", shopIds: JSON.parse(sessionStorage.getItem("shops")) });
  };
  const startOn = sessionStorage.getItem("startOn");
  sessionStorage.removeItem("startOn");
  if (startOn) (await import("./src/sync/signInFlow.js")).setStartRoute(JSON.parse(startOn));`;

test("the sidebar at 1280x620: Not sent is wholly inside the window; Payment not completed marks Sell (points 39 and 50)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SIGNED_IN, env: ENV, startUp: true, eachLoad: EACH_LOAD }, async (app) => {
    await app.open("refused", 1280, 620);
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-side-nav] [data-sync-chip=notSent]")`), "Not sent in the sidebar");
    await sleep(300);
    await shoot(app, "sidebar-not-sent-1280x620");
    const seen = await app.evaluate(`(() => {
      const chip = document.querySelector("[data-side-nav] [data-sync-chip=notSent]");
      const r = chip.getBoundingClientRect();
      const over = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const scroller = document.querySelector("[data-side-scroll]");
      return { top: r.top, bottom: r.bottom, window: innerHeight, reached: chip.contains(over), scrolls: scroller.scrollHeight > scroller.clientHeight, inScroller: scroller.contains(chip) };
    })()`);
    assert.ok(seen.top >= 0 && seen.bottom <= seen.window && seen.reached, `whole and in sight (${JSON.stringify(seen)})`);
    assert.deepEqual([seen.scrolls, seen.inScroller], [true, false], "the rows scroll on this window, Not sent does not go with them");

    await app.evaluate(`sessionStorage.setItem("startOn", JSON.stringify({ route: "MoMoNotCompleted", params: { amountPesewas: 500 } })), true`);
    await app.reload();
    await waitFor(() => app.evaluate(`/Payment not completed/.test(document.querySelector("main h1")?.textContent)`), "59");
    await sleep(300);
    await shoot(app, "payment-not-completed-1280");
    assert.deepEqual(await app.evaluate(`[...document.querySelectorAll("[data-side-nav] [aria-current=page]")].map((el) => el.getAttribute("data-side-row"))`), ["Sell"]);
  });
});

test("Items at 1280px: the first item is open; Cancel is off, on after a change, and puts the old value back (items_page 1 and 2)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await openItems(app, "shop", 1280, 720);
    const pane = `(() => {
      const form = document.querySelector("[data-items-pane]");
      const place = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, off: el.disabled }; };
      return { title: form.querySelector("#item-pane-title").textContent.trim(), first: document.querySelector("[data-item-row]").getAttribute("aria-current"), name: form.querySelector("input").value, left: form.getBoundingClientRect().left, right: form.getBoundingClientRect().right, remove: place(form.querySelector("[data-delete-item]")), cancel: place(form.querySelector("[data-cancel-item]")), save: place(form.querySelector("button[type=submit]")) };
    })()`;
    const before = await app.evaluate(pane);
    assert.deepEqual([before.title, before.first, before.name, before.cancel.off], ["Edit item · Bread", "true", "Bread", true]);
    assert.ok(before.remove.left - before.left < 30 && before.right - before.save.right < 30, "Delete item at the left end, Save at the right");
    assert.ok(before.cancel.left - before.remove.right >= 16 && before.save.left - before.cancel.right >= 11.5 && before.save.left - before.cancel.right <= 16, `Cancel beside Save (${JSON.stringify(before)})`);
    assert.ok(Math.abs(before.cancel.top - before.remove.top) < 4 && Math.abs(before.save.top - before.remove.top) < 4, "in one row");
    await app.evaluate(`document.querySelector("[data-items-pane] input").focus(), true`);
    await app.type("s");
    await waitFor(async () => (await app.evaluate(pane)).cancel.off === false, "Cancel is on");
    await shoot(app, "items-cancel-on-1280");
    assert.notEqual((await app.evaluate(pane)).name, "Bread");
    await app.click("^Cancel$");
    await waitFor(async () => (await app.evaluate(pane)).cancel.off, "Cancel is off again");
    assert.equal((await app.evaluate(pane)).name, "Bread");
    assert.equal(await app.evaluate(`/Choose an item/.test(document.body.innerText)`), false, "no hint line");
  });
});

test("Items with no items at 340, 360, 1024 and 1280px: one panel, three equal buttons and nothing else (items_page 3)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [PHONE, [360, 740], [1024, 768], [1280, 720]]) {
      const at = `${width}px`;
      await openItems(app, "empty", width, height);
      await shoot(app, `items-empty-${width}`);
      const seen = await app.evaluate(`(() => {
        const main = document.querySelector("main");
        const place = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, cut: el.scrollWidth > el.clientWidth + 1 }; };
        const buttons = [...main.querySelectorAll("button")].filter((b) => b.getClientRects().length);
        return { inputs: main.querySelectorAll("input").length, tiles: main.querySelectorAll("[data-item-filter]").length, names: buttons.map((b) => b.textContent.trim()), buttons: buttons.map(place), panel: place(document.querySelector("[data-items-none-panel]")), main: place(main), words: main.querySelector("[data-empty-hint]").textContent };
      })()`);
      assert.deepEqual([seen.inputs, seen.tiles, seen.names], [0, 0, ["Add from starter list", "Upload items", "+ New item"]], at);
      assert.equal(seen.words, "You have no items yet. Add one or choose from the starter list.");
      const [first, ...others] = seen.buttons;
      assert.ok(seen.buttons.every((one) => Math.abs(first.width - one.width) < 0.5 && Math.abs(first.height - one.height) < 0.5 && one.height >= 55.5 && !one.cut), `${at}: equal buttons (${JSON.stringify(seen.buttons)})`);
      assert.ok(Math.abs(seen.panel.left + seen.panel.right - seen.main.left - seen.main.right) < 2, `${at}: the panel is centred`);
      // Beside each other from 1280px; below it stacked, on the rail too (29 Dec 2026).
      others.forEach((one, index) => {
        const before = seen.buttons[index];
        if (width < 1280) assert.ok(one.top >= before.bottom, `${at}: one under the other`);
        else assert.ok(Math.abs(one.top - before.top) < 1 && one.left > before.right, `${at}: beside each other`);
      });
      if (width >= 768) assert.ok(Math.abs(seen.panel.width - 700) < 1, `${at}: a 700px panel (${seen.panel.width})`);
      await noSidewaysScroll(app, at);
    }
  });
});

// items_page point 4, changed by the owner (24 Dec 2026 11:42): "on the Items page 'Add from starter list' has NO item cap".
// It was not there above 20 items. Since 30 Dec 2026 it is in the row under the title on the phone, so it stays there
// under an empty filter too.
test("Items at 360px: Add from starter list is there with 24 items, and with an empty None left (items_page 4)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await openItems(app, "shop", 360, 740);
    const starter = `!!document.querySelector('main [data-add-row] button[aria-label="Add from starter list"]')`;
    assert.equal(await app.evaluate(starter), true, "24 items");
    await app.click("None left$");
    await waitFor(() => app.evaluate(`!document.querySelector("main [data-item-name]")`), "nothing under None left");
    await shoot(app, "items-none-left-360");
    assert.equal(await app.evaluate(starter), true, "the row stays over the empty line");
  });
});

// The other tests take theirs on the way; this one only takes the pictures no check above opens.
test("pictures of the changed screens at 1280px, and of set-up at 340, 360 and 1280px", { skip: SHOTS ? skip : "set SWEEP30B_S2_SHOTS_DIR to take the pictures", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { ...SEEDS, fresh: LOOK_SEEDS.fresh }, env: ENV }, async (app) => {
    const titled = (title) => waitFor(() => app.evaluate(`[...document.querySelectorAll("h1")].some((el) => el.getClientRects().length && el.textContent.trim().startsWith(${JSON.stringify(title)}))`), title);
    for (const [width, height] of [...PHONES, [1280, 720]]) {
      await app.open("fresh", width, height);
      await app.steps(["^With items", "^Continue$"]);
      for (const [name, title] of [["set-up-businesses", "What do you sell"], ["set-up-more-categories", "More categories"]]) {
        if (name === "set-up-more-categories") await app.steps(["^More categories$"]);
        await titled(title);
        await sleep(300);
        await shoot(app, `${name}-${width}`);
      }
    }
    await app.open("shop", 1280, 720);
    await app.tab("Money");
    await titled("My money");
    await sleep(400);
    await shoot(app, "my-money-1280");
    await app.tab("Owed");
    await waitFor(() => app.evaluate(`document.querySelectorAll("[data-owed-person]").length === 2`), "two people");
    await sleep(400);
    await shoot(app, "owed-1280");
    for (const [name, title] of [["what-sells", "What sells"], ["customers-and-sellers", "Customers and sellers"]]) {
      await app.open("owner", 1280, 720);
      await app.tab("Money");
      await waitFor(() => app.evaluate(`(() => { const row = document.querySelector("[data-more-details-row]"); row?.click(); return !!row; })()`), "More details");
      await app.click(`^${title}$`);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-export-buttons]")`), `${title}: the buttons`);
      await sleep(400);
      await shoot(app, `${name}-1280`);
    }
  });
});

test("an empty shop has one hint on Sell at 1280px (point 48)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: SELL_ENV }, async (app) => {
    const hint = "Tap an item to add it to the sale.";
    await app.open("sell", 1280, 720);
    await waitFor(() => app.evaluate(`document.body.innerText.includes(${JSON.stringify(hint)})`), "the hint while there are items");
    await app.open("empty", 1280, 720);
    await app.toSell();
    await app.evaluate(`(document.querySelector('[role="radio"][aria-label="Sell with items"]')?.click(), true)`);
    await sleep(400);
    await shoot(app, "sell-empty-1280");
    assert.equal(await app.evaluate(`document.body.innerText.includes(${JSON.stringify(hint)})`), false);
  });
});
