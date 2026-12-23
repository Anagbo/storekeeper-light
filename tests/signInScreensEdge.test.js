import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Sign-in item 7: screens 74, 75 and 76 and the header sync chips in real Edge at 340, 390, 768 and
// 1280: no sideways scroll, the main button visible or reachable, targets 48px or taller, the chip never
// pushes the shop name out entirely, nothing overlaps. The server is a stub in the page (register-shop
// answers with a session and a recovery code), so 76 is reached through a real Connect my shop.

const SHOP_NAME = "Ama’s Provision Store and Cold Drinks";
const COMMON = `
  for (const info of await indexedDB.databases()) {
    if (info.name && info.name.startsWith("storekeeper") && info.name !== "storekeeper-shop-test") {
      await new Promise((done) => { const request = indexedDB.deleteDatabase(info.name); request.onsuccess = request.onerror = request.onblocked = () => done(); });
    }
  }
  const { startShops, saveShopName } = await import("./src/db/shops.js");
  const { appDb } = await import("./src/db/appDb.js");
  const shop = await startShops();
  await setPreference("posSetupCompleted", true);
  await saveShopName(${JSON.stringify(SHOP_NAME)});
`;
const CONNECTED = `await appDb.settings.put({ key: "connectedShopIds", value: [shop.id] });`;
const SIGNED_IN = `await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "u1", role: "owner", shopIds: [shop.id], phone: "+233244123456", name: "Ama" });`;

const SEEDS = {
  chipSignIn: `${COMMON}${CONNECTED}`,
  chipNotSent: `${COMMON}${CONNECTED}
  await db.syncRejected.add({ recordId: "r1", table: "transactions", reason: "future_time", at: Date.now() });
  await db.syncRejected.add({ recordId: "r2", table: "transactions", reason: "non_integer_money", at: Date.now() });`,
  chipWaiting: `${COMMON}${CONNECTED}${SIGNED_IN}
  await recordCashSale({ amountPesewas: 500, cashReceivedPesewas: 500 });
  await db.outbox.toCollection().modify({ createdAt: Date.now() - 25 * 60000 });`,
  notice: `${COMMON}
  await recordCashSale({ amountPesewas: 500, cashReceivedPesewas: 500 });`,
  fresh: `${COMMON}
  const { setApiUrl } = await import("./src/sync/auth.js");
  await setApiUrl("http://stub.invalid");
  window.fetch = async (url) => {
    if (String(url).endsWith("/v1/auth/register-shop")) {
      return new Response(JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900000, refreshToken: "r".repeat(43), refreshExpiresAt: Date.now() + 86400000, userId: "u1", role: "owner", shopIds: [shop.id], deviceId: "d", recoveryCode: "K7MQ-4XPD-9TWE", needsRecoveryCode: false }), { status: 201 });
    }
    return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
  };`
};

const WIDTHS = [[340, 740], [390, 844], [768, 1024], [1280, 800]];

const MEASURE_CHIP = `(() => {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { t: r.top, b: r.bottom, l: r.left, r: r.right, w: r.width, h: r.height }; };
  const chip = document.querySelector("[data-sync-chip]");
  const pill = chip?.firstElementChild?.tagName === "SPAN" ? chip.firstElementChild : chip;
  const header = document.querySelector("header");
  const shop = header ? header.querySelector("[data-header-shop]") : document.querySelector("[data-side-shop]");
  const shopVisible = shop && !shop.closest(".sr-only");
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    text: chip ? (chip.getAttribute("aria-label") || chip.textContent.trim()) : "",
    chip: box(chip), pill: box(pill), shop: shopVisible ? box(shop) : null, phone: Boolean(header),
    textCut: chip ? [...chip.querySelectorAll("span")].some((s) => s.scrollWidth > s.clientWidth + 0.5) : false
  };
})()`;

const MEASURE_SCREEN = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { t: r.top, b: r.bottom, l: r.left, r: r.right, w: r.width, h: r.height }; };
  const area = document.querySelector("[data-page-area]");
  const column = document.querySelector("[data-auth-column]");
  const visible = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
  const targets = [...column.querySelectorAll("button, input, [data-written-row]")].filter(visible)
    .filter((el) => !(el.tagName === "INPUT" && el.type === "checkbox"))
    .map((el) => ({ name: (el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 30), ...box(el) }));
  const main = column.querySelector("[data-look=main]");
  const areaBox = box(area);
  const overlaps = [];
  const blocks = [...column.children].filter(visible).map(box);
  for (let i = 1; i < blocks.length; i += 1) if (blocks[i].t < blocks[i - 1].b - 0.5) overlaps.push(i);
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth, column: box(column), targets, overlaps,
    main: main && { ...box(main), text: main.textContent.trim(), reachable: box(main).b <= areaBox.t + area.scrollHeight + 0.5 },
    hasBack: [...column.querySelectorAll("button")].some((b) => /^Back$/.test((b.getAttribute("aria-label") || b.textContent).trim()))
  };
})()`;

function checkScreen(m, at, { mainText, back }) {
  assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll (${m.scrollWidth} > ${m.innerWidth})`);
  assert.equal(m.main?.text, mainText, `${at}: the one green button`);
  assert.ok(m.main.reachable, `${at}: ${mainText} visible or reachable by scrolling`);
  for (const target of m.targets) assert.ok(target.h >= 48 - 0.5, `${at}: "${target.name}" is ${target.h}px tall`);
  for (const target of m.targets) assert.ok(target.l >= -0.5 && target.r <= m.innerWidth + 0.5, `${at}: "${target.name}" inside the window`);
  assert.deepEqual(m.overlaps, [], `${at}: nothing overlaps`);
  // Wide (wide_v2 D): the form fills the inside of the 640px panel; its main button is 240px at the right.
  const wide = m.innerWidth >= 768;
  assert.ok(m.column.w <= (wide ? 582 : 480) + 0.5, `${at}: the form column fits the phone column or the panel (${m.column.w})`);
  if (wide) {
    assert.ok(Math.abs(m.main.w - 240) <= 0.5, `${at}: ${mainText} is 240px (${m.main.w})`);
    assert.ok(Math.abs(m.main.r - m.column.r) <= 0.5, `${at}: ${mainText} is at the right`);
  }
  assert.equal(m.hasBack, back, `${at}: Back ${back ? "shown" : "not shown"}`);
}

async function focusAndType(app, selector, index, text) {
  await waitFor(() => app.evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((e) => e.getClientRects().length)[${index}]; if (!el) return false; el.focus(); return true; })()`), `field ${selector} ${index}`);
  await app.type(text);
  await sleep(60);
}

test("74, 75, 76 and the header chips at 340, 390, 768 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: {} }, async (app) => {
    for (const [width, height] of WIDTHS) {
      // The chips: each one in the header spot (phone) or the sidebar or rail (wide).
      for (const [caseName, words] of [["chipNotSent", "Not sent (2)"], ["chipWaiting", "Waiting to sync (1)"], ["chipSignIn", "Sign in to sync"]]) {
        const at = `${width} ${caseName}`;
        await app.open(caseName, width, height);
        // The refused count is read after the first render: until it arrives a signed-out shop correctly
        // shows Sign in to sync, so wait for the chip's settled words, not only for a chip.
        const m = await waitFor(async () => { const value = await app.evaluate(MEASURE_CHIP); return value.chip && value.text.startsWith(words.slice(0, 8)) ? value : null; }, `${at}: the chip "${words}"`, 30_000);
        assert.equal(m.text.startsWith(words.slice(0, 8)), true, `${at}: "${m.text}"`);
        assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
        if (m.phone) {
          // layout_v2 point 3 (V2-1c): on the phone the words are a strip under the header, 28px or less, full width.
          assert.ok(m.chip.h <= 28 + 0.5, `${at}: the strip is 28px or less (${m.chip.h})`);
          assert.ok(Math.abs(m.chip.w - m.innerWidth) <= 0.5, `${at}: the strip is full width (${m.chip.w})`);
          assert.ok(m.shop.w >= 40, `${at}: the shop name keeps some room (${m.shop.w})`);
          assert.ok(m.chip.t >= m.shop.b - 0.5, `${at}: the strip is under the shop name row`);
          assert.ok(m.chip.r <= m.innerWidth + 0.5, `${at}: the strip is inside the window`);
          if (width >= 390) assert.equal(m.textCut, false, `${at}: the words are not cut at ${width}`);
        } else {
          assert.ok(m.chip.h >= 48 - 0.5, `${at}: 48px tap target (${m.chip.h})`);
        }
      }
      // The Home 22 notice after the first sale: under Sell, and Sell stays on the first screen. The app opens on Sell
      // (layout_v2 point 2); Home's content, with the notice, is the Money tab root.
      await app.open("notice", width, height);
      await app.toHome();
      const home = await waitFor(() => app.evaluate(`(() => {
        const sell = document.querySelector("[data-home-sell]");
        const notice = document.querySelector("[data-connect-notice]");
        if (!sell || !notice) return null;
        const s = sell.getBoundingClientRect();
        const n = notice.getBoundingClientRect();
        return { sellBottom: s.bottom, noticeTop: n.top, noticeRight: n.right, innerHeight, innerWidth, scrollWidth: document.documentElement.scrollWidth };
      })()`), `${width}: the Home notice`, 30_000);
      assert.ok(home.sellBottom <= home.innerHeight, `${width}: Sell is on the first screen (${home.sellBottom} > ${home.innerHeight})`);
      assert.ok(home.noticeTop >= home.sellBottom, `${width}: the notice is under Sell`);
      assert.ok(home.scrollWidth <= home.innerWidth && home.noticeRight <= home.innerWidth + 0.5, `${width}: no sideways scroll`);

      // 74 from the Sign in to sync chip (Back, since it was opened from the chip).
      await app.open("chipSignIn", width, height);
      await app.click("^Sign in to sync$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-auth-column]") && /Sign in/.test(document.querySelector("h1")?.textContent ?? "")`), `${width}: 74 opens`);
      await sleep(200);
      checkScreen(await app.evaluate(MEASURE_SCREEN), `${width} 74`, { mainText: "Sign in", back: true });

      // 75 from Settings, then 76 after a real Connect my shop against the stub.
      await app.open("fresh", width, height);
      if (width < 768) await app.openMenu("^Open menu$|^Menu$");
      await app.click("^Settings$");
      await app.click("^Connect my shop$");
      await waitFor(() => app.evaluate(`document.querySelector("h1")?.textContent === "Connect my shop"`), `${width}: 75 opens`);
      await sleep(200);
      checkScreen(await app.evaluate(MEASURE_SCREEN), `${width} 75`, { mainText: "Connect my shop", back: true });
      await focusAndType(app, "[data-auth-column] input[autocapitalize=words]", 0, "Ama Mensah");
      await focusAndType(app, "[data-auth-column] input[type=tel]", 0, "0244123456");
      await focusAndType(app, "[data-auth-column] input[inputmode=numeric]", 0, "482913");
      await focusAndType(app, "[data-auth-column] input[inputmode=numeric]", 1, "482913");
      await app.click("^Connect my shop$");
      await waitFor(() => app.evaluate(`document.querySelector("h1")?.textContent === "Your recovery code"`), `${width}: 76 opens`);
      await sleep(200);
      const code = await app.evaluate(`document.querySelector("[data-recovery-code]")?.textContent`);
      assert.equal(code, "K7MQ-4XPD-9TWE");
      const m76 = await app.evaluate(MEASURE_SCREEN);
      checkScreen(m76, `${width} 76`, { mainText: "Done", back: false });
      const codeBox = await app.evaluate(`(() => { const el = document.querySelector("[data-recovery-code]"); return { cut: el.scrollWidth > el.clientWidth + 0.5 }; })()`);
      assert.equal(codeBox.cut, false, `${width} 76: the code fits`);
    }
  });
});
