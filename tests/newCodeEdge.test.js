import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// 78 then 76 after a support reset (contract 78, decided 26 Dec 2026) in a real browser at 340 and 1280,
// against a fake server in the page: the owner signs in with the temporary PIN, chooses a PIN, and the new
// recovery code of the reply is on 76 until Done, then Home.
const SHOTS = "agent-handoff/layout-shots";
const TEMP = "482915";
const NEW_PIN = "905172";
const CODE = "K7MQ-4XPD-9TWE";
const seeds = {
  reset: `
  sessionStorage.clear();
  const shopId = await openFreshShop();
  const auth = await import("./src/sync/auth.js");
  const person = { userId: "owner-1", role: "owner", phone: "+233244123456" };
  await rememberShopAccounts([shopId], person, { replace: true });
  await auth.setApiUrl("http://fake.test");
  const json = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
  auth.setAuthFetch(async (url) => {
    const path = new URL(url).pathname;
    if (path === "/v1/auth/login") return json(403, { error: "pin_change_required" });
    if (path === "/v1/auth/change-pin") return json(200, { accessToken: "a", refreshToken: "stub-refresh", accessExpiresAt: Date.now() + 900000, refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: "owner", shopIds: [shopId], name: "Ama Mensah", needsRecoveryCode: false, recoveryCode: "${CODE}" });
    return json(404, { error: "not_found" });
  });
  const { setStartRoute } = await import("./src/sync/signInFlow.js");
  setStartRoute("SignIn");`
};
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

async function shot(app, name) {
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/newcode-${name}.png`, Buffer.from(data, "base64"));
}
async function fill(app, selector, text, index = 0) {
  await waitFor(() => app.evaluate(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; if (!el) return false; el.focus(); return true; })()`), selector);
  await app.type(text);
}
async function fits(app, where) {
  const measured = await app.measure();
  assert.ok(measured.scrollWidth <= measured.innerWidth, `${where}: no sideways scroll`);
  assert.deepEqual(measured.controls.filter((control) => control.overflow).map((control) => control.text || control.label), [], `${where}: nothing cut off`);
}
const codeShown = (app) => app.evaluate(`document.querySelector("[data-recovery-code]")?.innerText.trim() ?? ""`);
const bodyText = (app) => app.evaluate("document.body.innerText");
// Everything the tab and the phone keep: both storages, the address, the history entry and every database.
const KEPT = `(async () => {
  const kept = [Object.entries(sessionStorage), Object.entries(localStorage), location.href, history.state];
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((done, fail) => { const request = indexedDB.open(name); request.onsuccess = () => done(request.result); request.onerror = () => fail(request.error); });
    for (const store of db.objectStoreNames) {
      kept.push(await new Promise((done, fail) => { const request = db.transaction(store).objectStore(store).getAll(); request.onsuccess = () => done(request.result); request.onerror = () => fail(request.error); }));
    }
    db.close();
  }
  return JSON.stringify(kept);
})()`;

test("78 then 76 with a new recovery code at 340 and 1280", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of [[340, 740], [1280, 800]]) {
      await app.open("reset", width, height);
      await fill(app, "main input[type=tel]", "0244123456");
      await fill(app, "[data-pin-field] input", TEMP);
      await app.click("^Sign in$");
      await app.shows("^\\s*Save my PIN$");
      assert.doesNotMatch(await bodyText(app), /Your owner can reset it/, `${width}: no salesperson note for an owner`);
      await fits(app, `${width} 78`);
      await shot(app, `78-owner-${width}`);

      await fill(app, "[data-pin-field] input", NEW_PIN, 0);
      await fill(app, "[data-pin-field] input", NEW_PIN, 1);
      await app.click("^Save my PIN$");
      await waitFor(async () => (await codeShown(app)) === CODE, `${width}: 76 with the code`);
      await fits(app, `${width} 76`);
      await shot(app, `76-${width}`);
      const kept = await app.evaluate(KEPT);
      assert.ok(kept.includes("+233244123456"), `${width}: the check reads the real stores`);
      for (const secret of [CODE, TEMP, NEW_PIN]) assert.equal(kept.includes(secret), false, `${width}: no secret is kept`);

      await app.evaluate("history.back()");
      await sleep(300);
      assert.equal(await codeShown(app), CODE, `${width}: the phone's back does not lose the code`);
      await app.evaluate(`document.querySelector("[data-written-row] input").click()`);
      await app.click("^Done$");
      await waitFor(async () => (await codeShown(app)) === "", `${width}: 76 is left`);
      await sleep(300);
      const after = await bodyText(app);
      assert.equal(after.includes(CODE), false, `${width}: the code is gone`);
      assert.doesNotMatch(after, /Save my PIN|Your recovery code/, `${width}: out of the sign-in screens`);
    }
  });
});
