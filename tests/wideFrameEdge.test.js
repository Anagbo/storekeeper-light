import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.wide_v2, points A, H and I, in real Edge: the sidebar fits in the window with every row it can have, Back
// and the marked row follow the one rule of routes.js, and the page behind a dialog is the page it was opened from.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const START = `localStorage.clear(); sessionStorage.clear();
  const shopId = await openFreshShop();
  await (await import("./src/db/shops.js")).saveShopName("Ama’s Provision Store");
  await setPreference("hideAmounts", false);
  const { appDb } = await import("./src/db/appDb.js");
  await createProduct({ name: "Bread", pricePesewas: 1500 });
  await createProduct({ name: "Sugar", pricePesewas: 1800 });
  await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: 25000, dueDate: "", now: Date.now() - 86400000 * 5 });
  await recordCreditSale({ name: "Yaw Darko", phone: "", amountPesewas: 6750, dueDate: "", now: Date.now() - 86400000 * 3 });
  const signIn = async (me, role, shopIds) => {
    await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 9e8, userId: me.userId, role, shopIds, phone: "+233244123456", name: me.name });
    await rememberShopAccounts([shopId], { userId: me.userId, role }, { replace: true });
    await (await import("./src/sync/connection.js")).rememberConnectedShops([shopId]);
    await (await import("./src/sync/auth.js")).setApiUrl("http://fake.test");
    sessionStorage.setItem("frameServer", JSON.stringify({ userId: me.userId, name: me.name, role, shopIds }));
    await db.outbox.clear();
  };`;

const SEEDS = {
  // The tallest sidebar: a signed-in owner of two shops, with records the server refused (Not sent).
  worst: `${START}
  const second = await (await import("./src/db/shops.js")).createShop("Adum shop");
  await signIn({ userId: "owner-1", name: "Ama Mensah" }, "owner", [shopId, second.id]);
  await db.syncRejected.add({ recordId: "sig-1", table: "signatures", reason: "conflict", at: Date.now() });`,
  shared: `${START}
  await signIn({ userId: "sp-1", name: "Shop phone" }, "salesperson", [shopId]);
  await (await import("./src/sync/sellerList.js")).writeStoredSellers(db, { shared: true, sellers: [
    { userId: "c3", name: "Kofi Boateng", pinSet: true, salt: "AQIDBAUGBwgJCgsMDQ4PEA==", hash: "Lxzb3W3RugthZCLfRdjrGHqveXcdTKUHQLmbZARY/+A=", pinVersion: 1, iterations: 20000 }
  ] });`
};

// The fake server; and a watch for the loading line on the page while 87 or 88 is open, also for one moment.
const EACH_LOAD = `
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, init) => {
    if (!String(url).startsWith("http://fake.test")) return realFetch(url, init);
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (!new URL(url).pathname.endsWith("/auth/refresh")) return json(404, { error: "not_found" });
    return json(200, { accessToken: "a", accessExpiresAt: Date.now() + 9e5, refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 9e8, ...JSON.parse(sessionStorage.getItem("frameServer")) });
  };
  window.__loadingBehind = 0;
  new MutationObserver(() => {
    if (document.querySelector("[data-who-is-selling], [data-seller-pin-use]") && /Loading this screen/.test(document.body.textContent)) window.__loadingBehind += 1;
  }).observe(document.body, { childList: true, subtree: true, characterData: true });`;

const run = (body) => withEdgeApp({ seeds: SEEDS, env: ENV, startUp: true, eachLoad: EACH_LOAD }, body);

const setWindow = (app, width, height) => app.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });

const FRAME = `(() => {
  const shown = (el) => el.getClientRects().length > 0;
  const nav = document.querySelector("[data-side-nav]");
  const scroller = nav.querySelector("[data-side-scroll]");
  const place = (el) => { const r = el.getBoundingClientRect(); return { name: (el.getAttribute("aria-label") || el.textContent).replace(/\\s+/g, " ").trim(), top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
  return {
    mode: nav.getAttribute("data-side-nav"), window: innerHeight, navRight: nav.getBoundingClientRect().right,
    scrolls: scroller.scrollHeight - scroller.clientHeight, sideways: scroller.scrollWidth - scroller.clientWidth,
    controls: [...nav.querySelectorAll("button")].filter(shown).map(place),
    rows: [...nav.querySelectorAll("[data-side-row], [data-side-lock]")].filter(shown).map(place),
    status: [...nav.querySelectorAll("[role=status], [data-sync-chip]")].filter(shown).map(place)
  };
})()`;

test("(a) the sidebar in its worst state: every row and the status are inside the window at 1280x720 and 1024x768", { skip, timeout: 300_000 }, async () => {
  await run(async (app) => {
    await app.open("worst", 1280, 720);
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-side-nav] [data-sync-chip]")`), "Not sent in the sidebar");
    for (const [width, height, mode] of [[1280, 720, "sidebar"], [1024, 768, "rail"]]) {
      await setWindow(app, width, height);
      await waitFor(() => app.evaluate(`innerWidth === ${width} && document.querySelector("[data-side-nav]").getAttribute("data-side-nav") === "${mode}"`), `${width}: the ${mode}`);
      await sleep(300);
      const at = `${width}x${height}`;
      const frame = await app.evaluate(FRAME);
      const names = frame.controls.map(({ name }) => name).join(" | ");
      for (const row of [/Home/, /Sell/, /Debtors/, /Today’s transactions/, /My money/, /More details/, /Items/, /Customers/, /Settings/, /Lock/, /Not sent/, /Sign out/]) assert.match(names, row, `${at}: the row is there`);
      assert.ok(frame.status.length > 0, `${at}: the status is there`);
      for (const part of [...frame.controls, ...frame.status]) {
        assert.ok(part.top >= -0.5 && part.bottom <= frame.window + 0.5, `${at}: ${part.name} is inside the window (${part.top} to ${part.bottom} of ${frame.window})`);
        assert.ok(part.left >= -0.5 && part.right <= frame.navRight + 0.5, `${at}: ${part.name} is inside the sidebar`);
      }
      for (const row of frame.controls) assert.ok(row.height >= 47.5, `${at}: ${row.name} is 48px or taller (${row.height})`);
      assert.equal(frame.rows.length, 10, `${at}: nine pages and Lock`);
      for (const row of frame.rows) assert.ok(row.height <= 48.5, `${at}: ${row.name} is one line, 48px (${row.height})`);
      assert.equal(frame.scrolls, 0, `${at}: nothing is hidden below`);
      assert.equal(frame.sideways, 0, `${at}: nothing goes sideways`);
    }
  });
});

const PAGE = `(() => {
  const shown = (el) => el.getClientRects().length > 0 && !el.closest("[inert]");
  return {
    title: [...document.querySelectorAll("main [data-header-bar] h1")].filter(shown).map((el) => el.textContent.trim()).join(" | "),
    back: [...document.querySelectorAll("main button")].filter(shown).filter((el) => (el.getAttribute("aria-label") || el.textContent).trim() === "Back").map((el) => Math.round(el.getBoundingClientRect().top)),
    marked: [...document.querySelectorAll("[data-side-nav] [aria-current=page]")].map((el) => el.getAttribute("data-side-row"))
  };
})()`;

// Clicks a control of the page itself (the sidebar has rows with the same words).
const onPage = (app, source) => waitFor(() => app.evaluate(`(() => {
  const re = new RegExp(${JSON.stringify(source)});
  const el = [...document.querySelectorAll("main button")].find((b) => b.getClientRects().length && !b.disabled && (re.test(b.textContent.replace(/\\s+/g, " ").trim()) || re.test(b.getAttribute("aria-label") || "")));
  if (!el) return false;
  el.click();
  return true;
})()`), `on the page: ${source}`);
const row = (app, route) => waitFor(() => app.evaluate(`(() => { const el = document.querySelector('[data-side-row="${route}"]'); if (!el) return false; el.click(); return true; })()`), `the sidebar row ${route}`);

async function pageIs(app, at, { title, back, marked }) {
  const words = new RegExp(title);
  await waitFor(async () => words.test((await app.evaluate(PAGE)).title), `${at}: ${title}`);
  await sleep(200);
  const page = await app.evaluate(PAGE);
  assert.equal(page.back.length, back ? 1 : 0, `${at}: ${back ? "one Back" : "no Back"} (${page.title})`);
  if (back) assert.ok(page.back[0] < 160, `${at}: Back is at the top (${page.back[0]})`);
  assert.deepEqual(page.marked, [marked], `${at}: the marked row`);
}

test("(b) Back only on a page opened from another page, and the sidebar marks the section of the page", { skip, timeout: 300_000 }, async () => {
  await run(async (app) => {
    for (const [width, height] of [[1280, 800], [1024, 768]]) {
      await app.open("worst", width, height);
      const at = (words) => `${width} ${words}`;
      // 20's title is the sidebar's name of the page (wide_v2 E, W3).
      await pageIs(app, at("20 as the first page"), { title: "^Sell$", back: false, marked: "Sell" });

      for (const [route, title] of [["PeopleWhoOweYou", "^Debtors$"], ["TodaysTransactions", "ransactions"], ["MyMoney", "^My money$"], ["MoreDetails", "^More details$"], ["MyItems", "^Items$"], ["SettingsProfitTools", "^Settings$"], ["Home", ""], ["Sell", "^Sell$"]]) {
        await row(app, route);
        await pageIs(app, at(`${route} from the sidebar`), { title, back: false, marked: route });
      }

      await row(app, "Home");
      await onPage(app, "^Today’s transactions");
      await pageIs(app, at("24 from Home"), { title: "ransactions", back: true, marked: "TodaysTransactions" });
      await row(app, "PeopleWhoOweYou");
      await onPage(app, "Add debt$");
      await pageIs(app, at("17 from Owed"), { title: "^Who owes you\\?$", back: true, marked: "PeopleWhoOweYou" });
      await onPage(app, "^Back$");
      await pageIs(app, at("Owed after Back"), { title: "^Debtors$", back: false, marked: "PeopleWhoOweYou" });
      for (const [group, title] of [["WhatSells", "^What sells$"], ["HowMyStockFared", "^Stock$"], ["CustomersAndSellers", "^Customers and sellers$"]]) {
        await row(app, "MoreDetails");
        await waitFor(() => app.evaluate(`(() => { const el = document.querySelector('[data-details-group="${group}"]'); if (!el) return false; el.click(); return true; })()`), group);
        await pageIs(app, at(`${group} from More details`), { title, back: true, marked: "MoreDetails" });
      }
      await row(app, "MyItems");
      await onPage(app, "New item$");
      // On wide 40 and 41 are a pane of Items, not a page of their own.
      await pageIs(app, at("41 in Items"), { title: "^Items$", back: false, marked: "MyItems" });
      // sweep_30b point 50 (24 Dec 2026): Not sent has no row of its own in the sidebar, so it has Back, and Back works.
      await row(app, "MyMoney");
      await pageIs(app, at("My money before 79"), { title: "^My money$", back: false, marked: "MyMoney" });
      await app.evaluate(`document.querySelector("[data-side-nav] [data-sync-chip=notSent]").click(), true`);
      await pageIs(app, at("79 from My money"), { title: "^Not sent$", back: true, marked: "MyMoney" });
      await onPage(app, "^Back$");
      await pageIs(app, at("My money after 79"), { title: "^My money$", back: false, marked: "MyMoney" });
      await row(app, "SettingsProfitTools");
      await onPage(app, "^Staff and devices");
      // 82 is a pane of Settings since W3 (rules_global.wide_v2 F): no page of its own, so no Back. 84 opened from it is a page.
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-settings-pane=staff]")`), at("the pane 82"));
      await pageIs(app, at("82 in Settings"), { title: "^Settings$", back: false, marked: "SettingsProfitTools" });
    }
  });
});

test("(c) Collect keeps Owed behind it, as it was, and closing goes back to it", { skip, timeout: 300_000 }, async () => {
  await run(async (app) => {
    for (const [width, height] of [[1280, 800], [1024, 768]]) {
      await app.open("worst", width, height);
      await row(app, "PeopleWhoOweYou");
      await waitFor(() => app.evaluate(`(() => { const field = document.querySelector("main input"); if (!field) return false; field.focus(); return true; })()`), `${width}: Find a person`);
      await app.type("Yaw");
      await waitFor(() => app.evaluate(`!/Ama Boateng/.test(document.querySelector("main").textContent)`), `${width}: only Yaw`);
      for (const close of ["button", "Escape"]) {
        await onPage(app, "^Collect");
        await waitFor(() => app.evaluate(`!!document.querySelector("#collect-title")`), `${width}: Collect`);
        const behind = await app.evaluate(PAGE);
        assert.equal(behind.title, "Debtors", `${width}: Debtors is behind`);
        assert.equal(await app.evaluate(`!!document.querySelector("[data-home-row-1]")`), false, `${width}: Home is not`);
        assert.equal(await app.evaluate(`document.querySelector("main input").value`), "Yaw", `${width}: Owed is as it was`);
        assert.deepEqual(behind.marked, ["PeopleWhoOweYou"], `${width}: the marked row`);
        if (close === "button") await app.evaluate(`document.querySelector("[data-wide-dialog] button[aria-label^=Close]").click()`);
        else {
          for (const type of ["keyDown", "keyUp"]) await app.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        }
        await waitFor(() => app.evaluate(`!document.querySelector("#collect-title")`), `${width}: closed by ${close}`);
        await sleep(200);
        assert.equal((await app.evaluate(PAGE)).title, "Debtors", `${width}: back on Debtors`);
        assert.equal(await app.evaluate(`document.querySelector("main input").value`), "Yaw", `${width}: still as it was`);
      }
    }
  });
});

// W2 ITEM 5: the phone too. Behind the sheet is Sell with the shop's items, never the loading line, also after Close.
test("(c) phone: Who is selling (87) and Seller PIN (88) at the start have Sell behind them, never the loading line (340, 360)", { skip, timeout: 300_000 }, async () => {
  await run(async (app) => {
    for (const [width, height] of [[340, 640], [360, 740]]) {
      await app.open("shared", width, height);
      const never = async (at) => {
        await sleep(300);
        assert.equal(await app.evaluate(`[...document.querySelectorAll("[data-item-tile]")].some((tile) => /Bread/.test(tile.textContent) && tile.getClientRects().length > 0)`), true, `${width} ${at}: Sell with its items is behind`);
        assert.equal(await app.evaluate("window.__loadingBehind"), 0, `${width} ${at}: no loading line behind`);
        assert.equal(await app.evaluate(`/Loading this screen/.test(document.body.textContent)`), false, `${width} ${at}: no loading line`);
        assert.ok(await app.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${width} ${at}: no sideways scroll`);
      };
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-who-selling-sheet] [data-who-is-selling]")`), `${width}: 87`);
      await never("87");
      await app.click("^Kofi Boateng$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-seller-pin-sheet] [data-seller-pin-use]")`), `${width}: 88`);
      await never("88");
      await app.click("^Close$"); // named Close since sweep_30b U22 (was Back)
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-who-is-selling]")`), `${width}: 87 again`);
      await app.click("^Close$");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-who-is-selling]")`), `${width}: closed`);
      await never("after Close");
    }
  });
});

test("(c) Who is selling (87) and Seller PIN (88) at the start have Sell behind them, never the loading line", { skip, timeout: 300_000 }, async () => {
  await run(async (app) => {
    for (const [width, height] of [[1280, 800], [1024, 768]]) {
      await app.open("shared", width, height);
      const never = async (at) => {
        await sleep(300);
        assert.equal((await app.evaluate(PAGE)).title, "Sell",`${width} ${at}: Sell is behind`);
        assert.equal(await app.evaluate("window.__loadingBehind"), 0, `${width} ${at}: no loading line behind`);
        assert.equal(await app.evaluate(`/Loading this screen/.test(document.body.textContent)`), false, `${width} ${at}: no loading line`);
      };
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-who-is-selling]")`), `${width}: 87`);
      await never("87");
      await app.click("^Kofi Boateng$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-seller-pin-use]")`), `${width}: 88`);
      await never("88");
      await app.click("^Close$"); // named Close since sweep_30b U22 (was Back)
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-who-is-selling]")`), `${width}: 87 again`);
      await app.click("^Close$");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-who-is-selling]")`), `${width}: closed`);
      await never("after Close");
      // Nobody is chosen, so the sale still asks.
      await app.click("^Bread");
      await app.click("^Done$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-who-is-selling]")`), `${width}: Done asks who is selling`);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-result-amount]")`), false, `${width}: nothing recorded`);
    }
  });
});

test("the phone at 340 is as it was: Home and the Menu", { skip, timeout: 300_000 }, async () => {
  await run(async (app) => {
    await app.open("worst", 340, 740);
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-tab-bar]")`), "the bar");
    await app.toHome();
    await waitFor(() => app.evaluate(`document.querySelector("[data-tab-bar] [aria-current=page]")?.getAttribute("data-tab") === "Home"`), "Home");
    const fits = `document.documentElement.scrollWidth <= innerWidth`;
    assert.equal(await app.evaluate(`!!document.querySelector("[data-side-nav], [data-wide-content]")`), false, "no sidebar");
    assert.deepEqual(await app.evaluate(`[...document.querySelectorAll("[data-tab-bar] button")].map((el) => el.getAttribute("data-tab"))`), ["Home", "MyItems", "Sell", "PeopleWhoOweYou", "MyMoney"]);
    assert.equal(await app.evaluate(fits), true, "Home fits");
    await app.openMenu();
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-account-row]")`), "the Menu");
    const rows = await app.evaluate(`[...document.querySelectorAll("[data-account-row]")].map((el) => ({ row: el.getAttribute("data-account-row"), height: el.getBoundingClientRect().height }))`);
    assert.deepEqual(rows.map((one) => one.row), ["shop", "Customers", "MoreDetails", "SettingsProfitTools", "lock", "sign-out"]);
    for (const { row: name, height } of rows) assert.ok(height >= 53.5, `${name}: ${height}px`);
    assert.equal(await app.evaluate(fits), true, "the Menu fits");
  });
});
