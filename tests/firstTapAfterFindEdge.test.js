import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { press, windowHeight } from "./helpers/realTap.js";

// SLOW tier, real Edge. What the owner saw on a phone (30 Dec 2026): Sell with an empty sale, “On” typed in Find item, one
// tap on the tile Onions: the keyboard closed, Items and Amount came back and Onions was NOT added. The first tap adds
// it, however long it is, with and without the strip “Can’t reach the server”, with and without the Customer row.
// A desktop window has no keyboard: here the window is KEYBOARD_PX lower while Find item is typed in, and grows back
// between the finger's down and up, or just after the up.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const KEYBOARD_PX = 290;
const SIZES = [[340, 667], [360, 800], [412, 785], [412, 915]];
const PRESSES = [["touch 20ms", true, 20], ["touch 150ms", true, 150], ["touch 300ms", true, 300], ["mouse 150ms", false, 150], ["mouse 600ms", false, 600]];
const KEYBOARDS = ["no keyboard", "grows between down and up", "grows after the up"];

const shop = ({ strip, customer }) => `
  const shopId = await openFreshShop();
  await setPreference("shopName", "Benjamin’s");
  for (const name of ["Onions", "Rice", "Milk", "Sugar", "Bread", "Salt"]) await createProduct({ name, pricePesewas: 500 });
  ${customer ? `const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await db.priceLevels.bulkAdd([level("base", null, 0, true), level("w", "Wholesale", 1)]);` : ""}
  ${strip ? `const { appDb } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Benjamin" });
  await rememberShopAccounts([shopId], { userId: "owner-1", role: "owner" }, { replace: true });
  await auth.setApiUrl("http://127.0.0.1:1");` : ""}`;
const SHOPS = {
  "no strip, no Customer": { strip: false, customer: false },
  "no strip, Customer": { strip: false, customer: true },
  "strip, no Customer": { strip: true, customer: false },
  "strip, Customer": { strip: true, customer: true }
};

const SEEN = `(() => {
  const shown = (el) => Boolean(el && el.getClientRects().length);
  const tile = document.querySelector('[data-item-tile="Onions"]');
  const at = tile?.getBoundingClientRect();
  return {
    onions: at && { x: at.left + at.width * 0.4, y: at.top + at.height / 2 },
    underFinger: at && document.elementFromPoint(at.left + at.width * 0.4, at.top + at.height / 2)?.closest("[data-item-tile]")?.dataset.itemTile,
    tiles: [...document.querySelectorAll("[data-item-tile]")].map((el) => el.dataset.itemTile),
    newItem: [...document.querySelectorAll("main button")].some((el) => /New item$/.test(el.textContent) && shown(el)),
    added: tile?.querySelector("[data-count-badge]")?.textContent.trim() ?? "",
    mode: shown(document.querySelector("main [role=radiogroup]")), customer: shown(document.querySelector("[data-customer-tile]")),
    bar: shown(document.querySelector("[data-sell-bar]")), line: document.querySelector("[data-sale-line-text]")?.textContent ?? "",
    strip: document.querySelector("[data-sync-strip]")?.dataset.syncStrip ?? null
  };
})()`;
const seen = (app) => app.evaluate(SEEN);
const FIND = `document.querySelector("main input")`;

for (const [width, height] of SIZES) {
  test(`${width}x${height}: “On” in Find item, then one tap on Onions adds it`, { skip, timeout: 900_000 }, async () => {
    await withEdgeApp({ seeds: Object.fromEntries(Object.entries(SHOPS).map(([name, how]) => [name, shop(how)])), startUp: true }, async (app) => {
      const lost = [];
      let taps = 0;
      for (const [name, { strip, customer }] of Object.entries(SHOPS)) {
        await app.open(name, width, height);
        await app.send("Emulation.setFocusEmulationEnabled", { enabled: true });
        await waitFor(async () => { const now = await seen(app); return now.tiles.length > 0 && now.mode && now.strip === (strip ? "unreachable" : null) && now.customer === customer; }, `Sell: ${name}`, 60_000)
          .catch(async (error) => { throw new Error(`${error.message}: ${JSON.stringify(await seen(app))}`); });
        for (const keyboard of KEYBOARDS) for (const [how, touch, ms] of PRESSES) {
          const where = `${name}, ${keyboard}, ${how}`;
          // 1. The sale is empty; Find item is tapped and “On” typed.
          const empty = await seen(app);
          assert.equal(empty.line, "Add an item to continue.", where);
          await press(app, await app.evaluate(`(() => { const r = ${FIND}.getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2 }; })()`));
          await waitFor(() => app.evaluate(`document.activeElement === ${FIND}`), `${where}: the focus in Find item`);
          await app.type("On");
          await waitFor(async () => (await seen(app)).tiles.join() === "Onions", `${where}: Onions found`);
          if (keyboard !== "no keyboard") await windowHeight(app, width, height - KEYBOARD_PX);
          await sleep(200);
          // 2. Only Find item stays at the top.
          const typing = await seen(app);
          assert.deepEqual([typing.newItem, typing.mode, typing.bar, typing.underFinger], [true, false, false, "Onions"], where);
          const grows = async () => {
            await windowHeight(app, width, height);
            await waitFor(() => app.evaluate(`innerHeight === ${height}`), `${where}: the window has grown`);
          };
          await press(app, typing.onions, { touch, ms, between: keyboard === "grows between down and up" ? grows : null });
          if (keyboard === "grows after the up") await grows();
          // 3. One tap: in the sale, and the rows and the bar are back.
          taps += 1;
          await waitFor(async () => { const now = await seen(app); return now.mode && now.bar; }, `${where}: the rows are back`);
          await sleep(150);
          const after = await seen(app);
          if (after.added !== "×1" || after.line !== "1 item in this sale") lost.push(`${where}: “${after.added}”, “${after.line}”`);
          // The sale is empty and Find item too, for the next tap.
          await app.evaluate(`(document.querySelector('[data-tile-less="Onions"]')?.click(), true)`);
          await app.evaluate(`(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(${FIND}, ""); ${FIND}.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
          await waitFor(async () => { const now = await seen(app); return !now.added && now.tiles.length > 1; }, `${where}: empty again`);
          await sleep(500);
        }
      }
      console.log(`${width}x${height}: ${taps - lost.length} of ${taps} first taps added Onions${lost.length ? `\n  ${lost.join("\n  ")}` : ""}`);
      assert.equal(lost.length, 0, `${width}x${height}: ${lost.length} of ${taps} first taps were lost`);
    });
  });
}
