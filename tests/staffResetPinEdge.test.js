import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// 83 Reset PIN and 77 refused recovery (decided 26 Dec 2026) in a real browser, against a fake server in the
// page: the button and its sheet at 340 (phone), 800 (rail) and 1280 (wide), and 77 with its own line at 340.
const SHOTS = "agent-handoff/layout-shots";
const LINE = "Could not reach the server. Check your connection and try again.";
const TEMP = "482915";
const seeds = {
  staff: `
  const shopId = await openFreshShop();
  const { appDb } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama Mensah" });
  await rememberShopAccounts([shopId], { userId: "owner-1", role: "owner" }, { replace: true });
  await auth.setApiUrl("http://fake.test");
  window.__resets = 0;
  window.__refuse = true;
  const json = (status, body) => ({ ok: status < 300, status, text: async () => (body === undefined ? "" : JSON.stringify(body)) });
  auth.setAuthFetch(async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/v1/auth/refresh") return json(200, { accessToken: "a", refreshToken: "stub-refresh", accessExpiresAt: Date.now() + 900000, refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: "owner", shopIds: [shopId] });
    if (init.method === "GET" && path.endsWith("/staff")) return json(200, [{ userId: "u-2", name: "Kofi Boateng", phone: "+233208765432", role: "salesperson", devices: [] }]);
    if (init.method === "GET" && path === "/v1/devices") return json(200, []);
    if (path.endsWith("/staff/u-2/reset-pin")) {
      window.__resets += 1;
      await window.__hold;
      return window.__refuse ? json(500, { error: "failed" }) : json(204);
    }
    return json(404, { error: "not_found" });
  });`,
  forgot: `
  sessionStorage.clear();
  await openFreshShop();
  const auth = await import("./src/sync/auth.js");
  await auth.setApiUrl("http://fake.test");
  auth.setAuthFetch(async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: "invalid_credentials" }) }));
  const { setStartRoute } = await import("./src/sync/signInFlow.js");
  setStartRoute("ForgotPin");`
};
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

async function shot(app, name) {
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/reset-${name}.png`, Buffer.from(data, "base64"));
}
async function fill(app, selector, text, index = 0) {
  await waitFor(() => app.evaluate(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; if (!el) return false; el.focus(); return true; })()`), selector);
  await app.type(text);
}
async function fits(app, where) {
  const measured = await app.measure();
  assert.ok(measured.scrollWidth <= measured.innerWidth, `${where}: no sideways scroll`);
  assert.deepEqual(measured.controls.filter((control) => control.overflow).map((control) => control.text || control.label), [], `${where}: nothing cut off`);
  return measured.controls;
}
const SHEET = `document.querySelector("[data-staff-reset-sheet], [data-wide-dialog]")`;
const sheetText = (app) => app.evaluate(`${SHEET}?.innerText ?? ""`);
const boxOf = (app, selector) => app.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, width: r.width, height: r.height, disabled: Boolean(el.disabled) }; })()`);

test("83 Reset PIN and its sheet at 340, 800 and 1280; 77 refused at 340", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds, env: { VITE_SUPPORT_WHATSAPP: "+233598368442" } }, async (app) => {
    for (const [width, height] of [[340, 740], [800, 1100], [1280, 800]]) {
      await app.open("staff", width, height);
      if (width < 768) await app.openMenu();
      await app.click("^Settings$");
      await app.click("^Staff and devices");
      await app.click("^Kofi Boateng");
      await app.shows("^\\s*Reset PIN$");
      const reset = await boxOf(app, "[data-staff-reset]");
      const remove = await boxOf(app, "[data-staff-remove]");
      assert.ok(reset.height >= 48, `${width}: 48px target`);
      assert.ok(reset.bottom <= remove.top, `${width}: above Remove`);
      if (width >= 768) assert.ok(reset.width >= 160 && reset.width <= 240.5, `${width}: ${reset.width}px wide`);
      await fits(app, `${width} 83`);
      await app.evaluate(`document.querySelector("[data-staff-reset]").scrollIntoView({ block: "center" })`);
      await shot(app, `83-${width}`);

      await app.click("^Reset PIN$");
      await waitFor(async () => /Reset Kofi Boateng’s PIN\?/.test(await sheetText(app)), `${width}: the sheet`);
      assert.match(await sheetText(app), /Kofi Boateng will be signed out and must choose a new PIN\./);
      assert.equal((await boxOf(app, "[data-staff-reset-confirm]")).disabled, true, `${width}: disabled until six digits`);
      await fill(app, "[data-pin-field] input", TEMP);
      await waitFor(async () => !(await boxOf(app, "[data-staff-reset-confirm]")).disabled, `${width}: enabled`);
      for (const control of (await fits(app, `${width} sheet`)).filter(({ text }) => ["Reset PIN", "Cancel", "Show"].includes(text))) assert.ok(control.height >= 47.5, `${width}: ${control.text} is ${control.height}px`);
      await app.evaluate(`document.querySelector("[data-staff-reset-confirm]").scrollIntoView({ block: "end" })`);
      await shot(app, `83-sheet-${width}`);

      const idle = await boxOf(app, "[data-staff-reset-confirm]");
      await app.evaluate(`window.__hold = new Promise((resolve) => { window.__answer = resolve; }); document.querySelector("[data-staff-reset-confirm]").click()`);
      await waitFor(() => app.evaluate(`document.querySelector("[data-staff-reset-confirm]").innerText.trim() === "Resetting…"`), `${width}: Resetting…`);
      const sending = await boxOf(app, "[data-staff-reset-confirm]");
      assert.deepEqual([sending.width, sending.height, sending.disabled], [idle.width, idle.height, true], `${width}: the same size while it is sent`);
      await fits(app, `${width} resetting`);
      await app.evaluate("window.__answer()");
      await waitFor(async () => (await sheetText(app)).includes(LINE), `${width}: the server line`);
      assert.equal(await app.evaluate(`document.querySelector("[data-staff-reset-confirm]").innerText.trim()`), "Reset PIN", `${width}: the label is back`);
      await fits(app, `${width} refused sheet`);
      await shot(app, `83-refused-${width}`);
      // The refusal emptied the field: the temporary PIN is typed again.
      assert.equal(await app.evaluate(`document.querySelector("[data-pin-field] input").value`), "", `${width}: the PIN is dropped`);
      await fill(app, "[data-pin-field] input", TEMP);
      await waitFor(async () => !(await boxOf(app, "[data-staff-reset-confirm]")).disabled, `${width}: enabled again`);
      await app.evaluate(`window.__refuse = false; document.querySelector("[data-staff-reset-confirm]").click()`);
      await waitFor(() => app.evaluate(`!${SHEET}`), `${width}: the sheet closes`);
      await sleep(100);
      assert.equal(await app.evaluate("window.__resets"), 2);
      assert.equal(await app.evaluate(`document.querySelector("main h1").textContent`), "Kofi Boateng", `${width}: still on 83`);
      const kept = await app.evaluate(`JSON.stringify([Object.entries(sessionStorage), Object.entries(localStorage), location.href, history.state, document.body.innerText])`);
      assert.equal(kept.includes(TEMP), false, `${width}: the PIN is nowhere in the tab`);
    }

    await app.open("forgot", 340, 740);
    await app.shows("Contact support");
    await fill(app, "main input[type=tel]", "0244123456");
    await fill(app, "[data-recovery-code-field] input", "ABCD2345WXYZ");
    await fill(app, "[data-pin-field] input", "905172", 0);
    await fill(app, "[data-pin-field] input", "905172", 1);
    await app.click("^Set new PIN$");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-auth-error]")`), "the refused line");
    assert.equal(await app.evaluate(`document.querySelector("[data-auth-error]").innerText.trim()`), "Check the number and recovery code.");
    assert.doesNotMatch(await app.evaluate("document.body.innerText"), /15 minutes/);
    const field = await boxOf(app, "[data-recovery-code-field] input");
    const line = await boxOf(app, "[data-auth-error]");
    const pins = await boxOf(app, "[data-pin-field]");
    assert.ok(line.top >= field.bottom && line.bottom <= pins.top, "right under the code box");
    const button = await boxOf(app, "main button[type=submit]");
    const support = await boxOf(app, "[data-support-link]");
    assert.ok(support.top >= button.bottom && support.height >= 48, "Contact support is under Set new PIN");
    await fits(app, "340 77");
    await app.evaluate(`document.querySelector("[data-recovery-code-field]").scrollIntoView({ block: "start" })`);
    await shot(app, "77-refused-340");
    await app.open("forgot", 1280, 800);
    await app.shows("Contact support");
    await fits(app, "1280 77");
    await shot(app, "77-1280");
  });
});
