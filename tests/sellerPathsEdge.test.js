import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// The shared phone, every way of finishing a sale, in real Edge at 360 and 1280: Next on 15 (MoMo and Owe
// sales) and Received on 25 open 87 over the screen before anything is written; the phone's Back closes
// 87 and leaves the screen as it was; once a person is chosen the sale goes on and the records carry soldBy.
const SEED = `
  const shopId = await openFreshShop();
  const { saveReceivingNumber } = await import("./src/pos/momoConfig.js");
  await saveReceivingNumber({ enabled: true, number: "0241234567", network: "MTN" });
  await recordCreditSale({ amountPesewas: 5000, name: "Ama Mensah" });
  const { appDb } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "sp-1", role: "salesperson", shopIds: [shopId], phone: "+233244123456", name: "Shop phone" });
  await rememberShopAccounts([shopId], { userId: "sp-1", role: "salesperson" }, { replace: true });
  await auth.setApiUrl("http://fake.test");
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? "" : JSON.stringify(body)) });
  auth.setAuthFetch(async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/v1/auth/refresh") return json(200, { accessToken: "a", refreshToken: "stub-refresh", accessExpiresAt: Date.now() + 900000, refreshExpiresAt: Date.now() + 86400000, userId: "sp-1", role: "salesperson", shopIds: [shopId] });
    if (init.method === "POST" && path === "/v1/device/sellers/c3/pin") return json(200, { userId: "c3", pinVersion: 2 });
    return json(404, { error: "not_found" });
  });
  const { writeStoredSellers } = await import("./src/sync/sellerList.js");
  await writeStoredSellers(db, { shared: true, sellers: [
    { userId: "c3", name: "Kofi Boateng", pinSet: true, salt: "AQIDBAUGBwgJCgsMDQ4PEA==", hash: "Lxzb3W3RugthZCLfRdjrGHqveXcdTKUHQLmbZARY/+A=", pinVersion: 1, iterations: 20000 }
  ] });
  window.__records = async () => [...await db.transactions.toArray(), ...await db.payments.toArray()].map((record) => ({ id: record.id, type: record.type ?? "payment", soldBy: record.soldBy ?? null }));
`;

const text = (app) => app.evaluate("document.body.innerText");
const shows = (app, re, what) => waitFor(async () => re.test(await text(app)), what);
const records = (app) => app.evaluate("window.__records()");
const asking = (app) => app.evaluate(`!!document.querySelector("[data-who-is-selling]")`);

async function fillPin(app, form, index, value) {
  await waitFor(() => app.evaluate(`(() => { const el = document.querySelectorAll("${form} [data-pin-field] input")[${index}]; if (!el || el.disabled) return false; el.focus(); return true; })()`), `${form} PIN field ${index}`);
  await app.type(value);
}

// 87 is on top of whatever asked: its row is what a tap at its middle hits, nothing scrolls sideways
// and nothing is cut off.
async function question(app, width, where) {
  await waitFor(() => asking(app), `${where}: 87`);
  assert.equal(await app.evaluate(`!!document.querySelector("[data-wide-dialog] [data-who-is-selling]")`), width >= 768, `${where}: a dialog on wide only`);
  const measured = await app.measure();
  assert.ok(measured.scrollWidth <= measured.innerWidth, `${where}: no sideways scroll`);
  await waitFor(() => app.evaluate(`(() => { document.getAnimations().forEach((a) => { try { a.finish(); } catch {} }); const row = document.querySelector('[data-seller-row="c3"]'); const box = row.getBoundingClientRect(); return row.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) && box.height >= 47.5 && box.bottom <= innerHeight; })()`), `${where}: 87 is on top and reachable`);
}

test("shared phone: MoMo, Owe and a debt payment each ask who is selling, at 360 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { shared: SEED } }, async (app) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      let where = `${width}px`;
      const click = (source) => app.click(source).catch(async (error) => {
        throw new Error(`${where}: ${error.message}. The page showed: ${(await text(app)).slice(0, 500)}`);
      });
      const see = (re, what) => shows(app, re, `${where}: ${what}`).catch(async (error) => {
        throw new Error(`${error.message}. The page showed: ${(await text(app)).slice(0, 500)}`);
      });
      const chooseKofi = async (pin) => {
        await click("^Kofi Boateng$");
        await fillPin(app, "[data-seller-pin-use]", 0, pin);
      };
      // Switch on 15 and Close: nobody is chosen again.
      const nobody = async () => {
        await click("^Switch$");
        await waitFor(() => asking(app), `${where}: Switch asks`);
        await click("^Close$");
        await waitFor(async () => !(await asking(app)), `${where}: 87 closed`);
      };
      const written = async (before) => (await records(app)).filter((record) => !before.some((old) => old.id === record.id));

      await app.open("shared", width, height);
      const seeded = await records(app);

      where = `${width}px MoMo`;
      await click("^Sell$");
      await see(/Customer pays/, "15");
      await click("^1$");
      await click("^2$");
      await click("^Next · ");
      await question(app, width, where);
      assert.deepEqual(await written(seeded), [], `${where}: nothing written before the question`);
      await app.evaluate("history.back()");
      await waitFor(async () => !(await asking(app)), `${where}: Back closes 87`);
      await see(/Customer pays/, "15 again");
      assert.deepEqual(await written(seeded), [], `${where}: Back records nothing`);
      await click("^Next · ");
      await question(app, width, where);
      await chooseKofi("4821");
      await fillPin(app, "[data-seller-pin-change]", 0, "2580");
      await fillPin(app, "[data-seller-pin-change]", 1, "2580");
      await click("^Save PIN$");
      await click("^MoMo$");
      await click("^Next$");
      await click("Customer sends to my number");
      await see(/Before you tap Received/, "62");
      await click("^Received$");
      await see(/Sale recorded/, "the sale went on");
      const momo = await written(seeded);
      assert.deepEqual(momo.map((record) => [record.type, record.soldBy]), [["sale", "c3"]], `${where}: the MoMo sale`);

      where = `${width}px Owe`;
      // V2-4: on the phone the merchant-confirmed MoMo sale returns to Sell with the strip (no New sale); wide keeps 30.
      if (width >= 768) await click("^New sale$");
      else assert.equal(await app.evaluate(`!!document.querySelector("[data-sale-strip]")`), true, `${where}: the strip`);
      await see(/Selling as Kofi Boateng/, "the chip");
      await nobody();
      const beforeOwe = await records(app);
      await click("^1$");
      await click("^2$");
      await click("^Next · ");
      await question(app, width, where);
      assert.deepEqual(await written(beforeOwe), [], `${where}: nothing written before the question`);
      await chooseKofi("2580");
      await click("^Owe$");
      await click("^Next$");
      await click("Ama Mensah");
      await click("^Next$");
      await see(/When will/, "18");
      // 18's Save by its accessible name: the slim header's sync indicator is named "Saved on this device"
      // (layout_v2 point 3) and comes first on the page.
      await click("^Save · ");
      await see(/Saved as credit|owes/i, "31");
      await waitFor(async () => (await written(beforeOwe)).length > 0, `${where}: the credit sale`);
      for (const record of await written(beforeOwe)) assert.equal(record.soldBy, "c3", `${where}: ${record.type}`);

      where = `${width}px debt payment`;
      await click("^Done$");
      await click("^Sell$");
      await nobody();
      const beforeCollect = await records(app);
      await click("^(Owed|People who owe you)");
      await click("Ama Mensah");
      await click("^(Collect|Receive)");
      await see(/Collect from Ama Mensah/i, "25");
      await click("^Received$");
      await question(app, width, where);
      assert.deepEqual(await written(beforeCollect), [], `${where}: nothing written before the question`);
      await chooseKofi("2580");
      await see(/Payment received/i, "28");
      const collected = await written(beforeCollect);
      assert.deepEqual(collected.map((record) => [record.type, record.soldBy]).sort(), [["income", "c3"], ["payment", "c3"]], `${where}: income and payment`);

      const stored = await app.evaluate(`JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), history.state])`);
      assert.equal(/4821|2580/.test(stored), false, `${width}: no PIN kept`);
    }
  });
});
