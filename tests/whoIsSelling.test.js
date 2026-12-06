import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { createShopDatabase } from "../src/db/db.js";
import { updateShopState } from "../src/db/shopState.js";
import { appDb } from "../src/db/appDb.js";
import { getAuthState, loadAuth, logout, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { resetSellerListMemory, writeStoredSellers } from "../src/sync/sellerList.js";
import {
  IDLE_LOCK_MS, askWhoIsSelling, chooseSeller, chosenSeller, closeWhoIsSelling, getSellingAs, noteActivity, resetSellingAs, switchSeller
} from "../src/sync/sellingAs.js";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Shared phone, item 3: who is selling lives in memory; 5 minutes without activity, Switch, sign-out,
// a shop switch and leaving the list clear it. 87 greys a person without a seller PIN.
const SHOP = "shop-who";
const KOFI = { userId: "c3", name: "Kofi", pinSet: true, salt: "AQIDBAUGBwgJCgsMDQ4PEA==", hash: "Lxzb3W3RugthZCLfRdjrGHqveXcdTKUHQLmbZARY/+A=", pinVersion: 1, iterations: 20000 };
const AMA = { userId: "c4", name: "Ama", pinSet: false, salt: null, hash: null, pinVersion: 0, iterations: 20000 };
let database;
let counter = 0;

beforeEach(async () => {
  counter += 1;
  updateShopState({ shopId: SHOP });
  database = createShopDatabase(SHOP, { name: `who-selling-${counter}` });
  await database.open();
  resetSellerListMemory();
  resetSellingAs();
  await writeStoredSellers(database, { shared: true, sellers: [KOFI, AMA] });
});
afterEach(() => {
  mock.timers.reset();
  resetSellingAs();
  database.close();
});

test("a chosen person is the seller of the open shop only, and a reload (memory gone) asks again", () => {
  assert.equal(chosenSeller(), null);
  chooseSeller(KOFI);
  assert.deepEqual(chosenSeller(), { userId: "c3", name: "Kofi" });
  assert.equal(chosenSeller("another-shop"), null);
  resetSellingAs();
  assert.equal(chosenSeller(), null);
});

test("idle lock: 5 minutes without activity clear the choice and open 87; activity starts the 5 minutes again", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  chooseSeller(KOFI);
  mock.timers.tick(IDLE_LOCK_MS - 1000);
  noteActivity();
  mock.timers.tick(IDLE_LOCK_MS - 1000);
  assert.deepEqual(chosenSeller(), { userId: "c3", name: "Kofi" }, "activity kept it");
  mock.timers.tick(1000);
  assert.equal(chosenSeller(), null);
  assert.equal(getSellingAs().asking, true, "87 asks");
});

test("Switch clears the choice and asks; Close leaves nobody chosen and drops the waiting action", () => {
  chooseSeller(KOFI);
  switchSeller();
  assert.equal(chosenSeller(), null);
  assert.equal(getSellingAs().asking, true);
  let continued = 0;
  askWhoIsSelling(() => { continued += 1; });
  closeWhoIsSelling();
  chooseSeller(KOFI);
  assert.equal(continued, 0);
  askWhoIsSelling(() => { continued += 1; });
  chooseSeller(KOFI);
  assert.equal(continued, 1, "the action that asked runs once a person is chosen");
});

test("sign-out, a shop switch and leaving the list clear the choice", async () => {
  resetAuthMemory();
  await appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "c2", role: "salesperson", shopIds: [SHOP] });
  await loadAuth();
  assert.equal(getAuthState().state, "signedIn");
  chooseSeller(KOFI);
  setAuthFetch(async () => ({ ok: true, status: 204, text: async () => "" }));
  await setApiUrl("http://fake.test");
  await logout();
  assert.equal(chosenSeller(), null, "sign-out");
  chooseSeller(KOFI);
  updateShopState({ shopId: "other" });
  assert.equal(chosenSeller(SHOP), null, "shop switch");
  updateShopState({ shopId: SHOP });
  chooseSeller(KOFI);
  await writeStoredSellers(database, { shared: true, sellers: [AMA] });
  assert.equal(chosenSeller(), null, "removed from the list");
  chooseSeller(KOFI);
  await writeStoredSellers(database, null);
  assert.equal(chosenSeller(), null, "phone no longer shared");
});

test("87: one row per person; a person without a PIN is greyed with the reason and cannot be chosen", async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  const { default: WhoIsSelling } = await loadJsx("src/pos/WhoIsSelling.jsx");
  const chosen = [];
  let closed = 0;
  const view = render({ type: WhoIsSelling, props: { sellers: [KOFI, AMA], onChoose: (seller) => chosen.push(seller.userId), onClose: () => { closed += 1; } } });
  const nodes = [...walk(view.tree)];
  assert.ok(textOf(view.tree).includes("Who is selling?"));
  const rows = nodes.filter((node) => node.type === "button" && node.props["data-seller-row"] !== undefined);
  assert.deepEqual(rows.map((row) => [textOf(row), Boolean(row.props.disabled)]), [["Kofi", false], ["AmaAsk the owner to set your seller PIN.", true]]);
  const reason = nodes.find((node) => node.props?.id === rows[1].props["aria-describedby"]);
  assert.equal(textOf(reason), "Ask the owner to set your seller PIN.", "the disabled row shows its reason");
  rows[0].props.onClick();
  assert.deepEqual(chosen, ["c3"]);
  nodes.find((node) => node.type === "button" && node.props["aria-label"] === "Close").props.onClick();
  assert.equal(closed, 1);
});
