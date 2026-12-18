import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// 4 Dec 2026 in a real browser: 78 says why Save my PIN is off and has Sign out when nothing is behind
// it; the due words on Home; no sidebar rows on the wide sign-in and first-run screens; the narrow
// first-run cards hold their wrapped words.
const startOn = (route) => `
  sessionStorage.clear();
  const shopId = await openFreshShop();
  const { setStartRoute } = await import("./src/sync/signInFlow.js");
  setStartRoute(${JSON.stringify(route)});`;
const seeds = {
  pin: `${startOn("ChoosePin")}
  const { holdTemporaryPin } = await import("./src/sync/signInFlow.js");
  holdTemporaryPin("305718");`,
  reloaded: `await openFreshShop();`,
  signIn: startOn("SignIn"),
  connect: startOn("ConnectShop"),
  forgot: startOn("ForgotPin"),
  due: `sessionStorage.clear();
  await openFreshShop();
  await setPreference("hideAmounts", false);
  const day = new Date(Date.now() + 86400000);
  const dueDate = [day.getFullYear(), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0")].join("-");
  await recordCreditSale({ name: "Yaw", phone: "0244123456", amountPesewas: 1200, dueDate });`,
  firstRun: `await openFreshShop(); await setPreference("posSetupCompleted", false);`
};
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const WIDTHS = [[360, 740], [1280, 800]];
const bodyText = (app) => app.evaluate("document.body.innerText");
const shows = (app, re, what) => waitFor(async () => re.test(await bodyText(app)), what);
const noSideways = async (app, where) => assert.ok(await app.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${where}: no sideways scroll`);
const sideRows = (app) => app.evaluate(`document.querySelectorAll("[data-side-row]").length`);

test("78, due words and the wide sign-in flow at 360 and 1280", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of WIDTHS) {
      await app.open("pin", width, height);
      await shows(app, /Choose your own PIN/, `${width}: 78`);
      assert.equal(await app.evaluate(`document.querySelectorAll("main [data-pin-field]").length`), 2, `${width}: no Temporary PIN box`);
      for (let index = 0; index < 2; index += 1) {
        await waitFor(() => app.evaluate(`(() => { const el = document.querySelectorAll("main [data-pin-field] input")[${index}]; if (!el) return false; el.focus(); return true; })()`), "a PIN box");
        await app.type("305718");
      }
      await shows(app, /Choose a PIN that is different from your temporary PIN\./, `${width}: the reason`);
      const placed = await app.evaluate(`(() => {
        const hint = document.querySelector("[data-field-reason]").getBoundingClientRect();
        const save = [...document.querySelectorAll("main button[type=submit]")][0];
        const boxes = [...document.querySelectorAll("main [data-pin-field]")].at(-1).getBoundingClientRect();
        return { under: hint.top >= boxes.bottom, above: hint.bottom <= save.getBoundingClientRect().top, disabled: save.disabled };
      })()`);
      assert.deepEqual(placed, { under: true, above: true, disabled: true }, `${width}: under the boxes, above the button`);
      assert.match(await bodyText(app), /Sign out/, `${width}: a way out`);
      await noSideways(app, `${width} 78`);
      const kept = `JSON.stringify([Object.entries(sessionStorage), Object.entries(localStorage), location.href, history.state])`;
      assert.doesNotMatch(await app.evaluate(kept), /305718/, `${width}: no PIN in the tab`);

      // A reload in the middle of the flow: Sign in, with the reason.
      await app.open("reloaded", width, height);
      await shows(app, /Sign in again with your temporary PIN\./, `${width}: after the reload`);
      assert.doesNotMatch(await app.evaluate(kept), /305718/, `${width}: no PIN after the reload`);

      for (const name of ["pin", "signIn", "forgot", "firstRun"]) {
        await app.open(name, width, height);
        await waitFor(() => app.evaluate(`!!document.querySelector("main h1")`), `${width} ${name}`);
        assert.equal(await sideRows(app), 0, `${width} ${name}: no navigation rows`);
        assert.equal(await app.evaluate(`!!document.querySelector("[data-side-shop]")`), width >= 768, `${width} ${name}: the shop block is wide only`);
        if (width >= 768) assert.match(await app.evaluate(`document.querySelector("[data-side-nav]").innerText`), /Online|Offline/i, `${width} ${name}: the status`);
        await noSideways(app, `${width} ${name}`);
      }

      await app.open("due", width, height);
      await app.toHome();
      await shows(app, /Due tomorrow/, `${width}: Home due words`);
      await noSideways(app, `${width} due`);
    }
  });
});

test("75 says the two PINs differ, under the boxes and above Connect my shop, at 360 and 1280", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of WIDTHS) {
      await app.open("connect", width, height);
      await shows(app, /Connect my shop/, `${width}: 75`);
      for (const [index, pin] of ["404011", "404012"].entries()) {
        await waitFor(() => app.evaluate(`(() => { const el = document.querySelectorAll("main [data-pin-field] input")[${index}]; if (!el) return false; el.focus(); return true; })()`), "a PIN box");
        await app.type(pin);
      }
      await shows(app, /The two new PINs do not match\./, `${width}: the reason`);
      const placed = await app.evaluate(`(() => {
        const hint = document.querySelector("[data-field-reason]").getBoundingClientRect();
        const connect = document.querySelector("main button[type=submit]");
        const boxes = [...document.querySelectorAll("main [data-pin-field]")].at(-1).getBoundingClientRect();
        return { under: hint.top >= boxes.bottom, above: hint.bottom <= connect.getBoundingClientRect().top, disabled: connect.disabled };
      })()`);
      assert.deepEqual(placed, { under: true, above: true, disabled: true }, `${width}: under the boxes, above the button`);
      await noSideways(app, `${width} 75`);
    }
  });
});

test("first-run cards at 320, 340 and 360: the words stay inside; Sign in stays together", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const width of [320, 340, 360]) {
      await app.open("firstRun", width, 640);
      await shows(app, /See what sells best\./, `${width}: the card`);
      const measured = await app.evaluate(`(async () => {
        await document.fonts.ready;
        const gaps = [...document.querySelectorAll("main button[aria-pressed]")].map((card) => {
          const outer = card.getBoundingClientRect();
          const words = card.querySelector("strong").parentElement.getBoundingClientRect();
          return Math.min(words.top - outer.top, outer.bottom - words.bottom);
        });
        const link = document.querySelector("[data-setup-sign-in]");
        const node = link.firstChild;
        const topOf = (start) => { const range = document.createRange(); range.setStart(node, start); range.setEnd(node, start + 2); return Math.round(range.getBoundingClientRect().top); };
        const at = node.textContent.length;
        return { gaps, sign: topOf(at - 7), in: topOf(at - 2), sideways: document.documentElement.scrollWidth > innerWidth };
      })()`);
      assert.equal(measured.gaps.length, 2, `${width}: two cards`);
      for (const gap of measured.gaps) assert.ok(gap >= 12, `${width}: at least 12px above and below the words (${gap})`);
      assert.equal(measured.in, measured.sign, `${width}: "Sign in" on one line`);
      assert.equal(measured.sideways, false, `${width}: no sideways scroll`);
    }
  });
});
