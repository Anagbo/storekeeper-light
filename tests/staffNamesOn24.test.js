import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// Wiring 24 NAMES WITHOUT OPENING MY MONEY (12 Dec 2026): when Today’s transactions opens on the owner’s
// phone and the phone is online, the kept staff list is refreshed with the same fetch My money uses, at
// most once every 5 minutes, silently. Offline or a failure changes nothing on screen. Never on a
// salesperson’s phone.

const URL = "http://staff.test";
let m;
let shopId;
let app;
let staffAsks;
let staffReply;

afterEach(() => {
  app?.restoreConsole();
  app = null;
  setOnline(true);
});

function setOnline(value) {
  Object.defineProperty(globalThis.navigator, "onLine", { value, configurable: true });
}

// A shop signed in as `role` (user u-1), with a sale by u-1 and one by u-2, whose name is not kept yet.
async function shop(role = "owner") {
  ({ m, shopId } = await freshShop());
  staffAsks = 0;
  staffReply = () => [200, [{ userId: "u-1", name: "Ama" }, { userId: "u-2", name: "Kofi" }]];
  await m.setApiUrl(URL);
  m.setAuthFetch(async (url) => {
    const path = new globalThis.URL(url).pathname;
    let status = 404;
    let reply = { error: "not_found" };
    if (path === "/v1/auth/refresh") {
      [status, reply] = [200, { accessToken: "a.b.c", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "u-1", role, shopIds: [shopId] }];
    } else if (path === `/v1/shops/${shopId}/staff`) {
      staffAsks += 1;
      [status, reply] = staffReply();
    }
    return { ok: status < 300, status, text: async () => JSON.stringify(reply) };
  });
  await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role, shopIds: [shopId], phone: "+233244123456", name: "Ama" });
  await m.loadAuth();
  await m.rememberShopAccounts([shopId], { userId: "u-1", role }, { replace: true });
  await m.sales.recordCashSale({ amountPesewas: 500 });
  const other = await m.sales.recordCashSale({ amountPesewas: 700 });
  await m.db.transactions.update(other.id, { actorId: "u-2" });
  await m.db.syncState.put({ key: "saleSeller:u-2" });
}

async function open24(role) {
  app?.restoreConsole();
  app = await openAs(m, shopId, role);
  await goTo(app, "TodaysTransactions");
  for (let i = 0; i < 4; i += 1) {
    reloadQueries();
    await app.settle();
  }
}

const tagOf7 = () => {
  const row = [...walk(app.view.tree)].filter((node) => node.props?.role === "listitem")
    .find((item) => /7\.00/.test(textOf(item)));
  const tag = row && [...walk(row)].find((node) => node.props?.["data-sold-by"] !== undefined);
  return tag ? textOf(tag) : null;
};

test("owner online: 24 asks for the staff list once and the unknown name becomes the real name", async () => {
  await shop("owner");
  await open24("owner");
  assert.equal(staffAsks, 1);
  assert.equal(tagOf7(), "Sold by Kofi");
  assert.deepEqual((await m.db.syncState.get("staffNames")).staff.map((person) => person.name), ["Ama", "Kofi"]);
});

test("opening 24 again within 5 minutes does not ask again; after 5 minutes it does", async () => {
  await shop("owner");
  await open24("owner");
  await open24("owner");
  assert.equal(staffAsks, 1, "not again within 5 minutes");
  assert.equal(tagOf7(), "Sold by Kofi", "the kept names stay");
  await m.db.syncState.put({ key: "staffNamesAskedAt", at: Date.now() - 5 * 60_000 - 1 });
  await open24("owner");
  assert.equal(staffAsks, 2, "asked again after 5 minutes");
});

test("offline: nothing is asked and the row keeps Sold by a salesperson", async () => {
  await shop("owner");
  setOnline(false);
  await open24("owner");
  assert.equal(staffAsks, 0);
  assert.equal(tagOf7(), "Sold by a salesperson");
});

test("a failed ask changes nothing on screen", async () => {
  await shop("owner");
  staffReply = () => [500, { error: "server_error" }];
  await open24("owner");
  assert.equal(staffAsks, 1);
  assert.equal(tagOf7(), "Sold by a salesperson");
  assert.equal([...walk(app.view.tree)].some((node) => node.props?.role === "alert"), false, "no message");
});

test("a salesperson’s phone never asks for the staff list", async () => {
  await shop("salesperson");
  await open24("salesperson");
  assert.equal(staffAsks, 0);
});
