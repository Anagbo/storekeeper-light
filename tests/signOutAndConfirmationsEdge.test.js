import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wiring 23, 47 and 22 in real Edge: the Menu account block in the drawer, sidebar and rail, the sign-out
// question (focus, Escape, Back), and the "Signed out." line over the screen the person is on.

const NAME = "Akosua Owusu-Agyemang Boatemaa";

// An owner already signed in to the open shop.
const seed = `
  sessionStorage.clear();
  localStorage.clear();
  const shopId = await openFreshShop();
  const { getMeta, setShopIdentity } = await import("./src/db/meta.js");
  await getMeta();
  await setShopIdentity({ shopId, localOwnerActorId: "u-1" });
  const auth = await import("./src/sync/auth.js");
  auth.setAuthFetch(async (url) => {
    const login = url.endsWith("/auth/login");
    const reply = login ? { accessToken: "a", accessExpiresAt: Date.now() + 900000, refreshToken: "r", refreshExpiresAt: Date.now() + 9000000, userId: "u-1", name: "akosua owusu-agyemang boatemaa", role: "owner", limits: {}, planId: "pilot", shopIds: [shopId] } : { error: "unavailable" };
    return { ok: login, status: login ? 200 : 503, text: async () => JSON.stringify(reply) };
  });
  await auth.setApiUrl("http://localhost:8080");
  await auth.login({ phone: "0244123456", pin: "482913" });
  const { setPreference } = await import("./src/db/preferences.js");
  await setPreference("posSetupCompleted", true);
`;

const measure = (app, selector) => app.evaluate(`(() => {
  const box = (element) => { const r = element.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width }; };
  const root = document.querySelector(${JSON.stringify(selector)});
  if (!root) return null;
  return { box: box(root), buttons: [...root.querySelectorAll("button")].map((b) => ({ text: b.textContent.trim(), ...box(b) })), sideways: document.documentElement.scrollWidth > innerWidth, inside: root.scrollWidth <= root.clientWidth + 1, width: innerWidth, height: innerHeight, focus: document.activeElement?.textContent.trim() ?? "" };
})()`);

const exists = (app, selector) => app.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
const lineText = `document.querySelector("[data-signed-in-line]")?.textContent ?? null`;
const press = (app, selector) => app.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);

test("Menu block, sign-out question and Signed out. at 340, 360, 393, 768 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { in: seed } }, async (app) => {
    for (const [width, height] of [[340, 640], [360, 740], [393, 800], [768, 700], [1280, 800]]) {
      const phone = width < 768;
      // layout_v2 points 4 and 5: on the phone the account block is the account sheet (the header's account
      // button); the sidebar and rail keep the block at the bottom.
      const BLOCK = phone ? "[data-account-sheet]" : "[data-menu-account]";
      const OUT = phone ? "[data-account-row=sign-out]" : "[data-menu-account-action=sign-out]";
      const IN = phone ? "[data-account-row=sign-in]" : "[data-menu-account-action=sign-in]";
      await app.open("in", width, height);
      await app.toHome();
      await waitFor(() => exists(app, '[data-block="money-left"]'), `Home at ${width}px`);
      if (phone) await app.openMenu();
      await waitFor(() => exists(app, BLOCK), `the block at ${width}px`);
      await sleep(300);
      const block = await measure(app, BLOCK);
      assert.equal(block.sideways, false, `${width}: no sideways scroll`);
      assert.equal(block.inside, true, `${width}: nothing overflows the block`);
      assert.ok(block.box.left >= 0 && block.box.right <= block.width && block.box.bottom <= block.height, `${width}: the block on screen, bottom ${block.box.bottom} of ${block.height}`);
      assert.ok(block.buttons[0].height >= 48, `${width}: 48px row`);
      assert.match(await app.evaluate(`document.querySelector(${JSON.stringify(BLOCK)}).textContent`), new RegExp(`${NAME}Owner`));

      await press(app, OUT);
      await waitFor(() => exists(app, "[role=alertdialog]"), `the question at ${width}px`);
      const asked = await measure(app, "[role=alertdialog]");
      assert.equal(asked.focus, "Stay signed in", `${width}: Stay has the focus`);
      assert.equal(asked.sideways || !asked.inside, false, `${width}: the question fits`);
      assert.ok(asked.box.left >= 0 && asked.box.right <= asked.width && asked.box.top >= 0 && asked.box.bottom <= asked.height, `${width}: on screen`);
      assert.deepEqual(asked.buttons.map((b) => b.text), ["Stay signed in", "Sign out"]);
      assert.ok(asked.buttons.every((b) => b.height >= 48), `${width}: 48px buttons`);

      // Escape is Stay: the question goes, the Menu stays.
      await app.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
      await waitFor(async () => !(await exists(app, "[role=alertdialog]")), `Escape at ${width}px`);
      assert.equal(await exists(app, OUT), true, `${width}: still signed in, Menu still there`);
      // So is the phone's Back.
      await press(app, OUT);
      await waitFor(() => exists(app, "[role=alertdialog]"), "asked again");
      await app.evaluate(`history.back()`);
      await waitFor(async () => !(await exists(app, "[role=alertdialog]")), `Back at ${width}px`);
      assert.equal(await exists(app, OUT), true, `${width}: still signed in after Back`);

      await press(app, OUT);
      await waitFor(() => exists(app, "[role=alertdialog]"), "asked once more");
      await press(app, "[data-sign-out-confirm]");
      await waitFor(async () => (await app.evaluate(lineText)) === "Signed out.", `the line at ${width}px`);
      const line = await measure(app, "[data-signed-in-line]");
      assert.equal(line.sideways, false);
      assert.ok(line.box.top >= 0 && line.box.right <= line.width, `${width}: the line is on screen`);
      assert.equal(await exists(app, "[data-account-sheet], [data-menu-drawer]"), false, `${width}: the sheet closed`);
      if (phone) await app.openMenu();
      await waitFor(() => exists(app, IN),`Sign in row at ${width}px`);
      await waitFor(async () => (await app.evaluate(lineText)) === null, `the line gone at ${width}px`);
    }
  });
});

// A short window: the rows of the rail and the sidebar scroll, the account block stays at the bottom, in sight.
const SIDE = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, width: r.width }; };
  const hit = (el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); };
  const scroll = document.querySelector("[data-side-scroll]");
  const out = document.querySelector("[data-menu-account-action=sign-out]");
  scroll.scrollTop = 0;
  const atTop = { out: box(out), hit: hit(out) };
  const rows = [...scroll.querySelectorAll("[data-side-row], [data-side-lock]")].map((row) => {
    row.scrollIntoView({ block: "nearest" });
    return { name: row.getAttribute("data-side-row") ?? "Lock", hit: hit(row), ...box(row) };
  });
  scroll.scrollTop = scroll.scrollHeight;
  return { atTop, atEnd: { out: box(out), hit: hit(out) }, rows, place: box(scroll), page: document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth, innerHeight };
})()`;

test("rail and sidebar on a short window: Sign out in sight, every row reached by scrolling and no smaller", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { in: seed } }, async (app) => {
    for (const [width, height, rowHeight] of [[768, 700, 48], [768, 640, 48], [1280, 640, 48]]) {
      const at = `${width} x ${height}`;
      await app.open("in", width, height);
      await waitFor(() => exists(app, '[data-side-lock="lock"]'), `the Lock row at ${at}`);
      await waitFor(() => exists(app, "[data-menu-account-action=sign-out]"), `Sign out at ${at}`);
      const side = await app.evaluate(SIDE);
      for (const when of ["atTop", "atEnd"]) {
        const { out, hit } = side[when];
        assert.ok(hit && out.top >= side.place.bottom && out.bottom <= side.innerHeight && out.height >= 48, `${at}, ${when}: Sign out ${JSON.stringify(out)}`);
      }
      assert.deepEqual(side.rows.map((row) => row.name), ["Home", "Sell", "PeopleWhoOweYou", "TodaysTransactions", "MyMoney", "MoreDetails", "MyItems", "Customers", "SettingsProfitTools", "Lock"], at);
      for (const row of side.rows) {
        assert.ok(row.hit && row.top >= side.place.top - 0.5 && row.bottom <= side.place.bottom + 0.5, `${at}: ${row.name} reached ${JSON.stringify(row)}`);
        assert.ok(row.height >= rowHeight, `${at}: ${row.name} is ${row.height}px`);
      }
      assert.equal(side.page, true, `${at}: the page itself does not scroll`);
    }
  });
});

test("on a scrolled screen the line is still at the top of what is seen", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { in: seed } }, async (app) => {
    await app.open("in", 340, 480);
    await app.toHome();
    await waitFor(() => exists(app, '[data-block="money-left"]'), "Home");
    const scrolled = await app.evaluate(`(() => { const area = document.querySelector("[data-page-area]"); area.scrollTop = area.scrollHeight; return area.scrollTop; })()`);
    assert.ok(scrolled > 0, "Home scrolls here");
    await app.openMenu();
    await press(app, "[data-account-row=sign-out]");
    await waitFor(() => exists(app, "[role=alertdialog]"), "asked");
    await press(app, "[data-sign-out-confirm]");
    await waitFor(async () => (await app.evaluate(lineText)) === "Signed out.", "the line");
    const [line, area] = await app.evaluate(`["[data-signed-in-line] p", "[data-page-area]"].map((s) => document.querySelector(s).getBoundingClientRect().top)`);
    assert.ok(line >= area && line - area <= 40, `the line at ${line}, the page area at ${area}`);
  });
});
