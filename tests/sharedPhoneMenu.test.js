import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Wiring 23 and 47 (7 Dec 2026): on a phone shared by several sellers the Sign out dialog says so and
// the Menu block has no Sign out. The real browser part is sharedPhoneMenuEdge.test.js.

const URL = "http://localhost:8080";
const fixture = JSON.parse(readFileSync(new globalThis.URL("./fixtures/contract/auth/login.json", import.meta.url), "utf8"));
const SELLERS = [{ userId: "u-9", name: "kofi", pinSet: false }];

let app;
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const setOnline = (onLine) => Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine } });

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/signedInEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  app.resetAuthMemory();
  app.resetSellerListMemory();
  app.takeNotice();
  await app.setApiUrl(URL);
  const { id } = await app.startShops();
  await app.getMeta();
  await app.setShopIdentity({ shopId: id, localOwnerActorId: fixture.response.userId });
});

afterEach(() => {
  app.stopShopSync();
  Object.defineProperty(globalThis, "navigator", realNavigator);
});

async function signedIn(extra = {}) {
  app.setAuthFetch(async (url) => {
    const login = url.endsWith("/auth/login");
    const reply = login ? { ...fixture.response, accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 9_000_000, shopIds: [app.currentShopId()], name: "ama mensah", role: "salesperson", ...extra } : undefined;
    return { ok: true, status: login ? 200 : 204, text: async () => (reply ? JSON.stringify(reply) : "") };
  });
  await app.login({ phone: "0244123456", pin: "482913" });
  setOnline(true);
}

// The owner's switch and the list as kept on this phone.
const share = (sellers = SELLERS) => app.writeStoredSellers(app.currentShopDatabase(), { shared: true, sellers });

const nodes = (view) => [...walk(view.tree)];
const button = (view, name) => nodes(view).find((node) => node.type === "button" && textOf(node) === name);
const dialogText = () => {
  const view = render({ type: app.SignOutDialog, props: { onStay() {}, onSignedOut() {} } });
  const body = nodes(view).find((node) => node.props?.id === "sign-out-text");
  return { view, lines: nodes({ tree: body }).filter((node) => node.type === "p").map(textOf) };
};

const TEXT = "Unsent records stay on this phone.";
const OTHERS = "Other sellers use it too.";
const OFFLINE = "You are offline. Signing in again needs internet.";

test("47: not shared, the one line; the title names the person; Stay has the focus", async () => {
  await signedIn();
  const { view, lines } = dialogText();
  assert.match(textOf(view.tree), /Sign out Ama Mensah\?/);
  assert.deepEqual(lines, [TEXT]);
  assert.equal(button(view, "Stay signed in").props.autoFocus, true);
  assert.ok(button(view, "Sign out"));
});

test("47: shared, the second line; offline, the third", async () => {
  await signedIn();
  await share();
  assert.deepEqual(dialogText().lines, [TEXT, OTHERS]);
  setOnline(false);
  assert.deepEqual(dialogText().lines, [TEXT, OTHERS, OFFLINE]);
});

test("47: offline and not shared; the switch on with nobody on the list is not shared", async () => {
  await signedIn();
  setOnline(false);
  assert.deepEqual(dialogText().lines, [TEXT, OFFLINE]);
  await share([]);
  assert.deepEqual(dialogText().lines, [TEXT, OFFLINE]);
});
