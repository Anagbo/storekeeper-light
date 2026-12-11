import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Sign in phone field in real Edge at 340 and 1280: a number typed with its trunk 0 or pasted with +233
// gives the same national digits, and no key press is lost.

const SEED = `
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

const FIELD = `document.querySelector("[data-auth-column] input[type=tel]")`;

test("sign-in phone accepts a leading 0 and pasted formats in Edge at 340 and 1280", { skip: browser ? false : "no Chrome or Edge found", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { signIn: SEED }, env: {} }, async (app) => {
    for (const [width, height] of [[340, 740], [1280, 800]]) {
      const at = String(width);
      await app.open("signIn", width, height);
      await app.click("^Sign in to sync$");
      await waitFor(() => app.evaluate(`!!${FIELD}`), `${at}: the phone field`);
      const value = () => app.evaluate(`${FIELD}.value`);
      const focus = () => app.evaluate(`(() => { const f = ${FIELD}; f.focus(); f.select(); return true; })()`);

      await focus();
      await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
      await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
      await app.type("0");
      await waitFor(async () => (await value()) === "0", `${at}: the typed 0 stays visible`);
      await app.type("241234567");
      await waitFor(async () => (await value()) === "0241234567", `${at}: no key press lost (${await value()})`);
      await app.evaluate(`${FIELD}.blur()`);
      await waitFor(async () => (await value()) === "241234567", `${at}: settles on the national digits at blur (${await value()})`);

      for (const pasted of ["+233 24 123 4567", "024-123-4567"]) {
        await focus();
        await app.send("Input.insertText", { text: pasted });
        await app.evaluate(`${FIELD}.blur()`);
        await waitFor(async () => (await value()) === "241234567", `${at}: "${pasted}" gives 241234567 (${await value()})`);
      }

      await focus();
      await app.type("241234567");
      await app.evaluate(`${FIELD}.blur()`);
      await waitFor(async () => (await value()) === "241234567", `${at}: without the 0 still works`);
      await sleep(50);
    }
  });
});
