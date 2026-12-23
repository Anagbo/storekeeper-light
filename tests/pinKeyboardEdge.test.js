import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// PIN field keyboard behaviour in real Edge (Sign in at 1280, the in-place PIN prompt in Settings).
// Keys go through Input.dispatchKeyEvent; the PIN used here is a throwaway test value.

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
  await saveShopName("Ama’s Shop");
  await appDb.settings.put({ key: "connectedShopIds", value: [shop.id] });
`;
const SIGNED_IN = `await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "u1", role: "owner", shopIds: [shop.id], phone: "+233244123456", name: "Ama Mensah" });`;
const SEEDS = { signIn: COMMON, signedIn: COMMON + SIGNED_IN };

const KEYS = { Tab: 9, Backspace: 8, Enter: 13, Escape: 27, ArrowLeft: 37, ArrowRight: 39 };
async function press(app, key, modifiers = 0) {
  const base = { key, code: key, windowsVirtualKeyCode: KEYS[key] ?? key.toUpperCase().charCodeAt(0), modifiers };
  await app.send("Input.dispatchKeyEvent", { type: key === "Enter" ? "keyDown" : "rawKeyDown", ...(key === "Enter" ? { text: "\r" } : {}), ...base });
  await app.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}
async function digit(app, d) {
  await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: d, code: `Digit${d}`, text: d, windowsVirtualKeyCode: 48 + Number(d) });
  await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: d, code: `Digit${d}`, windowsVirtualKeyCode: 48 + Number(d) });
}
const STATE = `(() => {
  const a = document.activeElement;
  const field = document.querySelector("[data-pin-field] input");
  const boxes = [...document.querySelectorAll("[data-pin-box]")];
  return {
    active: a ? (a.matches("[data-pin-field] input") ? "pin" : (a.textContent || a.getAttribute("aria-label") || a.tagName).trim().slice(0, 40)) : null,
    value: field ? field.value : null,
    activeBoxes: boxes.filter((b) => b.hasAttribute("data-pin-active")).length,
    ringBoxes: boxes.filter((b) => getComputedStyle(b).boxShadow !== "none" && /rgb\(15, 23, 42\)/.test(getComputedStyle(b).boxShadow)).length,
  };
})()`;
const state = (app) => app.evaluate(STATE);

async function openSignIn(app) {
  await app.open("signIn", 1280, 800);
  await app.click("^Sign in to sync$");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-pin-field]")`), "74 opens");
  await app.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await app.evaluate(`document.querySelector("[data-pin-field] input").focus()`);
  await sleep(100);
}

test("PIN keyboard on Sign in at 1280", { skip: browser ? false : "no Chrome or Edge found", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: {} }, async (app) => {
    await app.open("signIn", 1280, 800);
    await app.click("^Sign in to sync$");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-pin-field]")`), "74 opens");
    await app.send("Emulation.setFocusEmulationEnabled", { enabled: true });

    // Tab order: phone, PIN, Show, (Sign in is disabled until the PIN is full), Forgot your PIN?
    await app.evaluate(`document.querySelector("[data-auth-column] input").focus()`);
    await app.type("0244123456");
    await sleep(150);
    const order = [];
    for (let i = 0; i < 3; i += 1) { await press(app, "Tab"); order.push((await state(app)).active); }
    assert.deepEqual(order, ["pin", "Show", "Forgot your PIN?"]);
    await press(app, "Tab", 8);
    assert.equal((await state(app)).active, "Show", "Shift+Tab goes back");
    await press(app, "Tab", 8);
    assert.equal((await state(app)).active, "pin");

    // Auto-advance, Backspace, arrows keep the caret at the end.
    await digit(app, "1"); await digit(app, "2");
    let s1 = await state(app);
    assert.equal(s1.value, "12");
    assert.equal(s1.activeBoxes, 1);
    await press(app, "ArrowLeft");
    await digit(app, "3");
    assert.equal((await state(app)).value, "123", "an arrow key never moves the caret into the middle");
    await press(app, "Backspace");
    assert.equal((await state(app)).value, "12");
    await press(app, "Backspace"); await press(app, "Backspace"); await press(app, "Backspace");
    assert.equal((await state(app)).value, "");

    // Six digits: the focus lands on Sign in, the last box shows no ring.
    for (const d of "482913") await digit(app, d);
    await waitFor(async () => (await state(app)).active === "Sign in", "focus on Sign in");
    s1 = await state(app);
    assert.equal(s1.activeBoxes, 0, "no active box once the focus left");
    assert.equal(s1.ringBoxes, 0, "no ring on the last box");

    // Going back does not pull the focus again. On wide Sign in is in the action bar, the last thing of the panel
    // (wide_v2 B, C, D), so Forgot your PIN? comes between it and Show, as the eye reads them.
    const back = [];
    for (let i = 0; i < 3; i += 1) { await press(app, "Tab", 8); back.push((await state(app)).active); }
    assert.deepEqual(back, ["Forgot your PIN?", "Show", "pin"]);
    await press(app, "Backspace");
    await sleep(200);
    s1 = await state(app);
    assert.equal(s1.active, "pin");
    assert.equal(s1.value, "48291");
    await digit(app, "3");
    await waitFor(async () => (await state(app)).active === "Sign in", "focus on Sign in again");

    // Enter submits.
    await press(app, "Enter");
    await waitFor(() => app.evaluate(`/Could not reach the server/.test(document.body.innerText)`), "Enter submitted: the sign-in answered with its message");
  });
});

test("PIN prompt in Settings: first box focused, Cancel and Escape return to the opener", { skip: browser ? false : "no Chrome or Edge found", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: {} }, async (app) => {
    await app.open("signedIn", 1280, 800);
    await app.click("^Settings$");
    await app.click("^New recovery code$");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-new-code-ask]")`), "the PIN step");
    await app.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    assert.equal((await state(app)).active, "pin", "the PIN box takes the focus");
    for (const d of "482913") await digit(app, d);
    await waitFor(async () => (await state(app)).active === "New recovery code", "focus on the save button");
    await app.evaluate(`document.querySelector("[data-pin-field] input").focus()`);
    await press(app, "Escape");
    await waitFor(async () => (await state(app)).active === "New recovery code", "Escape returns to the opener");
    await app.click("^New recovery code$");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-new-code-ask]")`), "the PIN step again");
    await app.click("^Cancel$");
    await waitFor(async () => (await state(app)).active === "New recovery code", "Cancel returns to the opener");
  });
});
