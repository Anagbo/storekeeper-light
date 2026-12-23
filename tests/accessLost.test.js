import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wiring 92 You were removed / moved (AccessLost, approved 6 Dec 2026): the three reasons, the held
// outbox (never pushed, never deleted, kept for the person who made the records), Try again, Continue in
// {shop}, the state across a reload, and Sign in (74) never revealing removed_from_shop for a wrong PIN.

const NEW_SHOP = "0193a8c0-0000-7000-8000-0000000000b2";
const SELLER = "sp-1";
const OWNER = "owner-1";
let app;
let shopId;
let server;

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/accessLostEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== app.appDb.name) await Dexie.delete(name);
  for (const table of app.appDb.tables) await table.clear();
  app.resetAuthMemory();
  app.resetAccessLostMemory();
  app.resetServerAwake();
  server = { refuse: null, refreshRefuse: null, shopIds: [], pushes: [], pulls: [], login: null };
  app.setAuthFetch(async (url, init) => {
    const { pathname, searchParams } = new globalThis.URL(url);
    const key = `${init.method} ${pathname}`;
    const reply = (status, body) => ({ ok: status < 300, status, text: async () => (body == null ? "" : JSON.stringify(body)) });
    const session = () => ({ accessToken: "a", refreshToken: "r", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000, userId: app.getAuthState().userId, role: app.getAuthState().role, shopIds: server.shopIds });
    if (key === "POST /v1/auth/refresh") return server.refreshRefuse ? reply(403, { error: server.refreshRefuse }) : reply(200, session());
    if (key === "POST /v1/auth/logout") return reply(204, null);
    if (key === "POST /v1/auth/login") return reply(...server.login());
    const refused = server.refuse && (searchParams.get("shopId") ?? JSON.parse(init.body ?? "{}").shopId) === server.refuse.shopId;
    if (key === "POST /v1/sync/push") {
      if (refused) return reply(403, server.refuse.body);
      const body = JSON.parse(init.body);
      server.pushes.push(body);
      return reply(200, { acceptedIds: [...body.events, ...body.things].map((record) => record.id), rejected: [], cursor: 1 });
    }
    if (key === "GET /v1/sync/pull") {
      server.pulls.push(searchParams.get("shopId"));
      if (refused) return reply(403, server.refuse.body);
      return reply(200, { events: [], things: [], cursor: 0, hasMore: false });
    }
    return reply(404, { error: "not_found" });
  });
  await app.setApiUrl("http://fake.test");
  await app.startShops();
  shopId = app.currentShopId();
  await app.saveShopName("Accra Shop");
  await app.setPreference("posSetupCompleted", true);
});

// This phone signed in as `userId` with the session listing `shopIds` (the server agrees).
async function signInAs(userId, role, shopIds = [shopId]) {
  app.resetAuthMemory();
  server.shopIds = shopIds;
  await app.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId, role, shopIds, phone: "+233208765432", name: "Kofi" });
  await app.rememberShopAccounts(shopIds, { userId, role }, { replace: true });
  await app.loadAuth();
}

async function sellTwice() {
  await app.recordCashSale({ amountPesewas: 1500 });
  await app.recordCashSale({ amountPesewas: 700 });
}

const refusal = (error, extra = {}) => ({ shopId, body: { error, message: "server text", ...extra } });
const unsentRows = () => app.currentShopDatabase().outbox.count();
const salesActors = async () => (await app.currentShopDatabase().transactions.toArray()).map((row) => row.actorId).sort();

// One sync run of the open shop, to the end.
async function syncNow(reason = "signIn") {
  app.stopShopSync();
  const engine = app.startShopSync(shopId, { target: {} });
  await engine.idle();
  const result = await engine.run(reason);
  await engine.idle();
  return result;
}

// The salesperson made two sales, then the server says `error` on the next sync.
async function loseAccess(error, extra) {
  await signInAs(SELLER, "salesperson");
  await sellTwice();
  server.refuse = refusal(error, extra);
  server.shopIds = error === "moved_shop" ? [NEW_SHOP] : [];
  await syncNow();
  return app.getAccessLost();
}

async function settle(view, rounds = 12) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  view.rerender();
}
async function until(view, check, what) {
  const end = Date.now() + 10_000;
  while (!(await check())) {
    assert.ok(Date.now() < end, `${what}: ${textOf(view.tree)}`);
    await settle(view, 2);
  }
}
const nodes = (view) => [...walk(view.tree)];
const buttons = (view) => nodes(view).filter((node) => node.type === "button").map((node) => textOf(node));
const byData = (view, name) => nodes(view).find((node) => node.props?.[name] !== undefined);
const renderScreen = (lost, props = {}) => render({ type: app.AccessLostScreen, props: { lost, ...props } });

// ---- Reasons and the three variants ----

test("a sync answered removed_from_shop: the state, the hold for the salesperson, nothing deleted", async () => {
  const lost = await loseAccess("removed_from_shop");
  assert.equal(lost.reason, "removed_from_shop");
  assert.equal(lost.shopId, shopId);
  assert.equal(lost.shopName, "Accra Shop");
  assert.deepEqual(await app.heldShop(shopId), { userId: SELLER, reason: "removed_from_shop", at: (await app.heldShop(shopId)).at });
  assert.equal(server.pushes.length, 0);
  assert.equal(await app.countUnsentSales(app.currentShopDatabase()), 2);
  assert.ok((await unsentRows()) >= 2);
});

test("each variant shows the approved title, line, unsent count and buttons", async () => {
  await signInAs(SELLER, "salesperson");
  await sellTwice();
  const base = { shopId, shopName: "Accra Shop", userId: SELLER, at: 1 };
  const cases = [
    [{ ...base, reason: "removed_from_shop" }, "You were removed from Accra Shop", "Ask the owner to add you again. You cannot sell on this phone until then.", "2 sales are not sent yet. They stay on this phone.", ["Try again", "Sign out"]],
    [{ ...base, reason: "moved_shop", toShopId: NEW_SHOP, toShopName: "Kumasi Branch" }, "You were moved to Kumasi Branch", "From now on your sales go to that shop.", "2 sales for Accra Shop are not sent yet. They cannot be sent to the old shop.", ["Continue in Kumasi Branch", "Try again"]],
    [{ ...base, reason: "device_revoked" }, "This phone was removed", "The owner removed this phone from Accra Shop. Ask the owner if this is a mistake.", "2 sales are not sent yet. They stay on this phone.", ["Try again", "Sign out"]]
  ];
  for (const [lost, title, line, note, labels] of cases) {
    const view = renderScreen(lost);
    await until(view, () => byData(view, "data-access-lost-unsent"), `${lost.reason}: unsent note`);
    assert.equal(textOf(nodes(view).find((node) => node.type === "h1")), title, lost.reason);
    assert.equal(textOf(byData(view, "data-access-lost-line")), line, lost.reason);
    assert.equal(textOf(byData(view, "data-access-lost-unsent")), note, lost.reason);
    assert.equal(byData(view, "data-access-lost-unsent").props["data-access-lost-unsent"], 2);
    assert.deepEqual(buttons(view), labels, lost.reason);
    // One primary action: the first button.
    assert.deepEqual(nodes(view).filter((node) => node.type === "button").map((node) => node.props["data-look"]), ["main", "other"], lost.reason);
  }
  // One sale reads in the singular; none shows no note.
  assert.equal(app.accessLostTexts({ ...base, reason: "removed_from_shop" }, 1).note, "1 sale is not sent yet. It stays on this phone.");
  assert.equal(app.accessLostTexts({ ...base, reason: "moved_shop", toShopName: "Kumasi Branch" }, 1).note, "1 sale for Accra Shop is not sent yet. It cannot be sent to the old shop.");
  assert.equal(app.accessLostTexts({ ...base, reason: "removed_from_shop" }, 0).note, "");
});

test("moved_shop keeps toShopId and toShopName from the server; device_revoked on refresh is noted too", async () => {
  const moved = await loseAccess("moved_shop", { toShopId: NEW_SHOP, toShopName: "Kumasi Branch" });
  assert.equal(moved.reason, "moved_shop");
  assert.equal(moved.toShopId, NEW_SHOP);
  assert.equal(moved.toShopName, "Kumasi Branch");
  await app.clearAccessLost();
  // Still signed in to the shop; the sync and then the refresh are refused for the phone.
  await signInAs(SELLER, "salesperson");
  server.refuse = refusal("forbidden");
  server.refreshRefuse = "device_revoked";
  await syncNow();
  assert.equal(app.getAccessLost().reason, "device_revoked");
});

test("a plain 403 without a reason does not raise the screen", async () => {
  await signInAs(SELLER, "salesperson");
  server.refuse = refusal("forbidden");
  server.shopIds = [];
  await syncNow();
  assert.equal(app.getAccessLost(), null);
  assert.equal(await app.heldShop(shopId), null);
});

// ---- The held outbox ----

test("Sign out keeps the held records on the phone, and the hold", async () => {
  await loseAccess("removed_from_shop");
  const before = await unsentRows();
  const signedIn = [];
  const view = renderScreen(app.getAccessLost(), { onSignIn: (phone) => signedIn.push(phone) });
  await settle(view);
  byData(view, "data-access-lost-sign-out").props.onClick();
  await until(view, () => signedIn.length === 1, "sign out done");
  assert.equal(app.getAuthState().state, "signedOut");
  assert.equal(app.getAccessLost(), null);
  assert.equal(await unsentRows(), before, "the outbox is untouched");
  assert.equal(await app.countUnsentSales(app.currentShopDatabase()), 2);
  assert.equal((await app.currentShopDatabase().transactions.count()), 2, "the sales are still stored");
  assert.equal((await app.heldShop(shopId)).userId, SELLER, "still held for the salesperson");
  assert.equal(signedIn[0], "+233208765432");
});

test("a different person signs in: nothing is sent under their id, the held records stay untouched", async () => {
  await loseAccess("removed_from_shop");
  await app.clearAccessLost();
  const before = await unsentRows();
  server.refuse = null;
  await signInAs(OWNER, "owner");
  const result = await syncNow();
  assert.ok(result.ok, "the owner’s sync runs (pull)");
  assert.equal(server.pushes.length, 0, "nothing pushed");
  assert.equal(await unsentRows(), before);
  assert.deepEqual(await salesActors(), [SELLER, SELLER], "never given the owner’s id");
  assert.equal((await app.heldShop(shopId)).userId, SELLER);
});

test("the same person signs in again after being re-added: the held records go under their own id", async () => {
  await loseAccess("removed_from_shop");
  await app.clearAccessLost();
  server.refuse = null;
  await signInAs(SELLER, "salesperson");
  const result = await syncNow();
  assert.ok(result.ok);
  const sales = new Set((await app.currentShopDatabase().transactions.toArray()).map((row) => row.id));
  const sent = server.pushes.flatMap((body) => body.events);
  assert.equal(sent.filter((event) => sales.has(event.id)).length, 2, "both sales sent");
  assert.ok(sent.every((event) => event.actorId === SELLER), "sent as the salesperson");
  assert.equal(await unsentRows(), 0);
  assert.equal(await app.heldShop(shopId), null, "the hold ended");
});

test("a held shop is never removed by the sign-in cleanup or deleteShop", async () => {
  await loseAccess("removed_from_shop");
  await app.clearAccessLost();
  // The sign-in cleanup removes only an empty local shop: a held one is never the empty one.
  const removed = [];
  const result = await app.afterSignIn({ shopIds: [NEW_SHOP] }, {
    join: async () => {}, open: async () => {}, remove: async (id) => removed.push(id), lastUsed: async () => NEW_SHOP,
    countRecords: async () => ({ hasRecords: false }), isLocalOnly: () => false, isOwner: () => false
  });
  assert.deepEqual(removed, []);
  assert.equal(result.replaced, null);
  await app.closeShop();
  await assert.rejects(app.deleteShop(shopId), /held records/);
});

test("the access-lost state, the hold and its owner survive a reload and a restart", async () => {
  await loseAccess("moved_shop", { toShopId: NEW_SHOP, toShopName: "Kumasi Branch" });
  app.stopShopSync();
  await app.closeShop();
  app.resetAccessLostMemory();
  app.resetAuthMemory();
  assert.equal(app.getAccessLost(), null);
  await app.startShops();
  const again = await app.loadAccessLost();
  assert.equal(again.reason, "moved_shop");
  assert.equal(again.toShopName, "Kumasi Branch");
  assert.equal(again.shopId, shopId);
  assert.equal((await app.heldShop(shopId)).userId, SELLER);
  assert.equal(await app.countUnsentSales(app.currentShopDatabase()), 2);
});

// ---- Try again and Continue in {shop} ----

test("Try again: still refused keeps the screen; after the owner adds the person back it recovers and sends", async () => {
  await loseAccess("removed_from_shop");
  const view = renderScreen(app.getAccessLost());
  await settle(view);
  byData(view, "data-access-lost-try-again").props.onClick();
  await until(view, () => byData(view, "data-access-lost-message"), "still refused");
  assert.equal(textOf(byData(view, "data-access-lost-message")), "The owner has not given you access again yet.");
  assert.notEqual(app.getAccessLost(), null);
  assert.equal(server.pushes.length, 0);

  server.refuse = null;
  server.shopIds = [shopId];
  byData(view, "data-access-lost-try-again").props.onClick();
  await until(view, () => app.getAccessLost() === null, "access back");
  assert.equal(server.pushes.flatMap((body) => body.events).filter((event) => event.actorId === SELLER).length, 2);
  assert.equal(await app.heldShop(shopId), null);
});

test("Try again with no answer says so; signed out it goes to Sign in and the records stay held", async () => {
  await loseAccess("removed_from_shop");
  app.setAuthFetch(async () => { throw new TypeError("Failed to fetch"); });
  Object.defineProperty(globalThis.navigator, "onLine", { configurable: true, get: () => true });
  const view = renderScreen(app.getAccessLost());
  await settle(view);
  byData(view, "data-access-lost-try-again").props.onClick();
  await until(view, () => byData(view, "data-access-lost-message"), "no answer");
  assert.equal(textOf(byData(view, "data-access-lost-message")), "Can’t reach StoreKeeper right now. Try again in a moment.");

  app.resetAuthMemory();
  await app.appDb.meta.put({ key: "auth", phone: "+233208765432" });
  await app.loadAuth();
  const signIn = [];
  const signedOut = renderScreen(app.getAccessLost(), { onSignIn: (phone) => signIn.push(phone) });
  await settle(signedOut);
  byData(signedOut, "data-access-lost-try-again").props.onClick();
  await until(signedOut, () => signIn.length === 1, "to Sign in");
  assert.equal(app.getAccessLost(), null);
  assert.equal((await app.heldShop(shopId)).userId, SELLER);
});

test("Continue in {shop} (moved) opens the new shop and clears the state; the old shop’s sales stay held", async () => {
  await loseAccess("moved_shop", { toShopId: NEW_SHOP, toShopName: "Kumasi Branch" });
  const view = renderScreen(app.getAccessLost());
  await settle(view);
  byData(view, "data-access-lost-continue").props.onClick();
  await until(view, () => app.getShopState().shopId === NEW_SHOP && app.getAccessLost() === null, "new shop open");
  assert.ok(await app.appDb.shops.get(NEW_SHOP), "joined");
  assert.equal((await app.heldShop(shopId)).userId, SELLER, "the old shop stays held");
  assert.equal(await app.withShopDatabase(shopId, app.countUnsentSales), 2);
  assert.equal(server.pushes.length, 0, "nothing sent to the old shop");
});

// ---- Sign in (74) ----

test("74: a wrong PIN keeps the usual line and never reveals removed_from_shop; a correct PIN raises 92", async () => {
  await app.rememberShopAccounts([shopId], { userId: SELLER, role: "salesperson" }, { replace: true });
  const signIn = () => render({ type: app.SignIn, props: { onSignedIn() {}, onNavigate() {} } });
  const fill = (view) => {
    const inputs = nodes(view).filter((node) => node.type === "input");
    inputs.find((node) => node.props.type === "tel").props.onChange({ target: { value: "020 876 5432" } });
    view.rerender();
    nodes(view).filter((node) => node.type === "input" && node.props.inputMode === "numeric")[0].props.onChange({ target: { value: "860241" } });
    view.rerender();
  };
  const submit = async (view) => {
    await nodes(view).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
    await settle(view);
  };
  server.login = () => [401, { error: "invalid_credentials", message: "x" }];
  const wrong = signIn();
  fill(wrong);
  await submit(wrong);
  // Screen 74 adds the server-reset guidance when the phone cannot offer to reconnect the shop.
  assert.equal(
    textOf(byData(wrong, "data-auth-error")),
    "Check the number and PIN, or try again in 15 minutes." +
      "If you were removed from this shop, ask your owner." +
      "If your shop’s server was reset, ask your owner."
  );
  assert.equal(app.getAccessLost(), null);
  // The removed line is the same for every wrong PIN, so it tells nothing; the server's own words never show.
  assert.doesNotMatch(textOf(wrong.tree), /removed_from_shop|by the owner/i);

  server.login = () => [403, { error: "removed_from_shop", message: "You were removed from this shop by the owner." }];
  const right = signIn();
  fill(right);
  await submit(right);
  assert.equal(byData(right, "data-auth-error"), undefined);
  assert.equal(app.getAccessLost().reason, "removed_from_shop");
  assert.equal((await app.heldShop(shopId)).userId, SELLER);
});

// ---- Real browser ----

const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const seeds = {
  removed: `
  const shopId = await openFreshShop();
  const { saveShopName } = await import("./src/db/shops.js");
  await saveShopName("Accra Shop");
  await recordCashSale({ amountPesewas: 1500 });
  await recordCashSale({ amountPesewas: 700 });
  const { appDb } = await import("./src/db/appDb.js");
  await appDb.meta.put({ key: "accessLost", reason: "removed_from_shop", shopId, shopName: "Accra Shop", userId: "sp-1", at: Date.now() });`
};

test("92 in the browser at 360 and 1280px: full-screen, the unsent note, 48px buttons not stretched", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds }, async (page) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      await page.open("removed", width, height);
      await waitFor(() => page.evaluate(`Boolean(document.querySelector("[data-access-lost-unsent]"))`), `${width}: screen 92`);
      const look = await page.evaluate(`(() => {
        const main = document.querySelector("[data-access-lost]");
        const r = main.getBoundingClientRect();
        const box = (b) => { const x = b.getBoundingClientRect(); return { text: b.textContent.trim(), height: x.height, width: x.width }; };
        return {
          cover: { width: r.width, height: r.height },
          title: main.querySelector("h1").textContent,
          note: main.querySelector("[data-access-lost-unsent]").textContent,
          buttons: [...main.querySelectorAll("button")].map(box),
          menu: [...document.querySelectorAll("button")].some((b) => /^(Open menu|Menu)$/.test(b.getAttribute("aria-label") ?? b.textContent.trim()) && !b.closest("[inert]")),
          fontSizes: [...main.querySelectorAll("p")].map((p) => parseFloat(getComputedStyle(p).fontSize))
        };
      })()`);
      assert.equal(look.title, "You were removed from Accra Shop");
      assert.equal(look.note, "2 sales are not sent yet. They stay on this phone.");
      assert.ok(look.cover.width >= width - 1 && look.cover.height >= height - 1, `${width}: covers the screen`);
      assert.equal(look.menu, false, `${width}: no menu reachable`);
      // Wide (wide_v2 C, D): the action bar, Sign out at the left of Try again.
      assert.deepEqual(look.buttons.map((b) => b.text), width >= 768 ? ["Sign out", "Try again"] : ["Try again", "Sign out"]);
      for (const b of look.buttons) {
        assert.ok(b.height >= 48, `${width}: ${b.text} 48px tall (${b.height})`);
        if (width >= 768) assert.ok(b.width <= 240, `${width}: ${b.text} not stretched (${b.width})`);
      }
      assert.ok(look.fontSizes.every((size) => size >= 17), `${width}: text 17px or larger (${look.fontSizes})`);
      const measured = await page.measure();
      assert.ok(measured.scrollWidth <= measured.innerWidth, `${width}: no sideways scroll`);
    }
  });
});
