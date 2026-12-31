import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Salesperson limits in a real browser: the Menu and Home, phone and wide, against the owner's.
const seed = (role) => `
  const shopId = await openFreshShop();
  await setPreference("hideAmounts", false);
  await recordCashSale({ amountPesewas: 5000 });
  await recordExpense({ amountPesewas: 1234, paidAmountPesewas: 1234, category: "transport", paidWith: "cash" });
  await becomeRole(shopId, ${JSON.stringify(role)});
`;
const seeds = { salesperson: seed("salesperson"), owner: seed("owner") };

const text = (app) => app.evaluate("document.body.innerText");
const rows = (app, selector) => app.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((el) => el.innerText.split("\\n")[0].trim() || el.getAttribute("aria-label"))`);
const homeLoaded = (app) => waitFor(() => app.evaluate(`/50\\.00/.test(document.querySelector("main").innerText)`), "Home’s amounts");

test("salesperson in the browser: the Menu and Home", { skip: !browser && "no browser", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of [[360, 740], [800, 1100], [1280, 800]]) {
      await app.open("salesperson", width, height);
      // The app opens on Sell (layout_v2 point 2); Home's content is the Home slot (the sidebar's Home on wide).
      await app.toHome();
      await homeLoaded(app);
      const home = await text(app);
      assert.match(home, /Money in today/i, `${width}`);
      for (const secret of [/12\.34/, /37\.66/, /Spent/i, /Money left/i, /My money/i]) assert.doesNotMatch(home, secret, `${width}`);
      const measured = await app.measure();
      assert.ok(measured.scrollWidth <= measured.innerWidth, `${width}: no sideways scroll`);
      assert.deepEqual(measured.controls.filter((control) => control.overflow).map((control) => control.text || control.label), [], `${width}: nothing cut off`);
      if (width < 768) {
        // layout_v2 points 4 and 5 replace the Menu drawer: the account sheet lists only Settings and the sign
        // rows (Home, Today’s transactions and Items are slots or live in one), and the bar has no Money slot.
        assert.deepEqual(await app.evaluate(`[...document.querySelectorAll("[data-tab-bar] button")].filter((b) => b.offsetParent).map((b) => b.getAttribute("data-tab"))`), ["Home", "MyItems", "Sell", "TodaysTransactions", "PeopleWhoOweYou"], `${width}: the bar`);
        await app.openMenu();
        await waitFor(() => app.evaluate("!!document.querySelector('[data-account-sheet] button[data-account-row]')"), "the account sheet");
        assert.deepEqual(await app.evaluate(`[...document.querySelectorAll("[data-account-sheet] button[data-account-row]")].map((b) => b.getAttribute("data-account-row"))`), ["Customers", "SettingsProfitTools", "sign-in"], `${width}: the account sheet`);
      } else {
        assert.deepEqual(await rows(app, "[data-side-row]"), ["Home", "Sell", "Debtors", "Today’s transactions", "Items", "Customers", "Settings"]);
      }
    }
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      await app.open("owner", width, height);
      await app.toHome();
      await homeLoaded(app);
      const home = await text(app);
      for (const seen of [/Money left today/i, /37\.66/, /Spent/i]) assert.match(home, seen, `owner ${width}`);
    }
  });
});
