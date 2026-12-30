// A server inside the page for the owner who may only look (Edge tests): it signs him in, lists his shops and gives their
// records page by page, so his shops load as they do on a phone. What it does can be changed while the app runs
// (window.__server.set) and is kept over a reload (localStorage).
import { toWire } from "../../src/sync/wire.js";
import { refresh, setApiUrl, setAuthFetch } from "../../src/sync/auth.js";
import { debt, openingCredit, person, product, sale, saleLine, saleReversal, stockEvent } from "./builders.js";
import { createFakeServer } from "./fakeServer.js";

const KEY = "viewer-server";
export const SHOP_NAMES = ["Madina", "Kwabena Ofori-Atta and Daughters Wholesale Provisions", "Osu", "Adenta", "Tema", "Kasoa"];
const LONG_PERSON = "Nana Akosua Agyeiwaa Boatemaa Owusu-Ansah";
const hex = (n, length) => n.toString(16).padStart(length, "0");
const idOf = (shop, kind, n) => `0193a8c0-${hex(shop + 1, 4)}-7000-8${hex(kind, 3)}-${hex(n, 12)}`;
export const viewerShopId = (shop) => idOf(shop, 0, 0);

const START = {
  shops: 2, profit: true, offline: false, delay: 0, pageSize: 500,
  // items of each shop; big: the first shop sells for ₵1,234,567.00; costless: the shops whose items have no cost.
  items: 12, big: true, costless: [], empty: false,
  // cost: what one of every item cost. costsSent: the costs are in the records also without the profit switch.
  cost: 300, costsSent: false,
  // The pages of these shops do not come: after this many pages of a shop nothing is answered.
  stopAfter: null, stopShop: null
};

function recordsOf(shop, { at, items, big, costless, empty, cost: costOfOne }) {
  const shopId = viewerShopId(shop);
  const own = { shopId, deviceId: "other-phone", actorId: "owner-1", v: 1 };
  const kept = (record, minutes = 0) => ({ ...record, ...own, createdAt: at - minutes * 60_000, updatedAt: at - minutes * 60_000 });
  const cost = costless.includes(shop) ? null : costOfOne;
  const things = [["shop", kept({ id: shopId, name: SHOP_NAMES[shop % SHOP_NAMES.length], country: "GH", currency: "GHS" }, 60)]];
  const events = [];
  const products = Array.from({ length: items }, (_, n) => kept(product({
    id: idOf(shop, 1, n), name: `Item ${String(n + 1).padStart(2, "0")}`, defaultPricePesewas: 500 + n * 10, trackStock: true, lowStockAtMilli: 5_000,
    ...(cost !== null && { cost_price_pesewas: cost })
  }), 50));
  products.forEach((record, n) => {
    things.push(["products", record]);
    // Every fourth item has nothing left, every third is low.
    const quantity = n % 4 === 3 ? 0 : n % 3 === 0 ? 3 : 60 + shop;
    if (quantity) events.push(["stockEvents", kept(stockEvent({ id: idOf(shop, 2, n), productId: record.id, quantity: quantity + (n === 0 ? 4 : 0), ...(cost !== null && { unitCostPesewas: cost }) }), 45)]);
  });
  if (empty || !products.length) return { things, events };
  const sell = (n, quantity, unitPricePesewas, unitCost, minutes) => kept(sale({
    id: idOf(shop, 3, n), amountPesewas: unitPricePesewas * quantity,
    items_json: JSON.stringify([saleLine({ productId: products[0].id, name: products[0].name, quantity, unitPricePesewas, cost: unitCost }, { saved: true })])
  }), minutes);
  const sales = [sell(0, 1, big && shop === 0 ? 123_456_700 : 612_000 + shop * 10_000, cost && (big && shop === 0 ? 98_765_400 : 400_000), 30), sell(1, 3, 700, cost, 20), sell(2, 2, 900, cost, 10)];
  events.push(...sales.map((record) => ["transactions", record]), ["transactions", kept(saleReversal(sales[2], { id: idOf(shop, 4, 0) }), 5)]);
  events.push(["transactions", kept({ id: idOf(shop, 4, 1), type: "expense", category: "transport", amountPesewas: 2_500, paidAmountPesewas: 2_500, payment_method: "cash", items_json: "[]", note: "" }, 4)]);
  const who = kept(person({ id: idOf(shop, 5, 0), name: LONG_PERSON, phone: "0244123456" }), 40);
  const owed = kept(debt({ id: idOf(shop, 6, 0), amountPesewas: 12_345_600 }, who), 40);
  things.push(["customers", who], ["debts", owed]);
  events.push(["transactions", kept(openingCredit(owed, { id: idOf(shop, 6, 1) }), 40)]);
  return { things, events };
}

function serverFor(state) {
  const server = createFakeServer({ shops: Array.from({ length: SHOP_NAMES.length }, (_, shop) => viewerShopId(shop)) });
  for (let shop = 0; shop < SHOP_NAMES.length; shop += 1) {
    const { things, events } = recordsOf(shop, state);
    const wire = [...things, ...events].flatMap(([table, record]) => toWire(table, record));
    for (let from = 0; from < wire.length; from += 200) {
      const part = wire.slice(from, from + 200);
      const answer = server.push({ shopId: viewerShopId(shop), things: part.filter((record) => record.kind), events: part.filter((record) => !record.kind) });
      if (answer.rejected.length) throw new Error(`The test server refused ${JSON.stringify(answer.rejected[0])}`);
    }
  }
  return server;
}

// roles: the right names of a viewer (tests/fixtures/contract/capabilities.json).
export async function startViewerServer(rights, start = {}) {
  let state = { ...START, at: Date.now(), ...start, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  let server = serverFor(state);
  const pages = {};
  const asked = [];
  const set = (changes) => {
    state = { ...state, ...changes };
    localStorage.setItem(KEY, JSON.stringify(state));
    if (["items", "big", "costless", "empty"].some((name) => name in changes)) server = serverFor(state);
    return true;
  };
  const session = () => {
    const shopIds = (state.list ?? Array.from({ length: state.shops }, (_, shop) => shop)).map(viewerShopId);
    return {
      accessToken: "a", refreshToken: "stub", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000,
      userId: "u-1", role: "viewer", name: "Kwame Mensah", shopIds,
      shops: shopIds.map((id, index) => ({ id, name: SHOP_NAMES[(state.list?.[index] ?? index)], phoneLetter: null })),
      capabilities: rights.filter((right) => state.profit || right !== "view_profit"), limits: {}, planCapabilities: rights, planId: "pilot"
    };
  };
  const reply = (status, body) => ({ ok: status < 300, status, text: async () => (body == null ? "" : JSON.stringify(body)) });
  setAuthFetch(async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    asked.push({ call: `${init.method} ${pathname}`, shopId: searchParams.get("shopId"), token: Boolean(init.headers?.authorization) });
    if (state.offline) throw new TypeError("Failed to fetch");
    if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay));
    if (pathname === "/v1/auth/login" || pathname === "/v1/auth/refresh") return reply(200, session());
    if (pathname !== "/v1/sync/pull") return reply(404, { error: "not_found" });
    const shopId = searchParams.get("shopId");
    pages[shopId] = (pages[shopId] ?? 0) + 1;
    if (state.stopAfter !== null && shopId === viewerShopId(state.stopShop ?? 0) && pages[shopId] > state.stopAfter) return new Promise(() => {});
    const page = server.pull({ shopId, since: Number(searchParams.get("since") ?? 0), limit: Math.min(state.pageSize, Number(searchParams.get("limit") ?? 500)), role: state.profit || state.costsSent ? "owner" : "viewer" });
    // The same server after a reload.
    return reply(200, { ...page, serverEpoch: "viewer-epoch" });
  });
  await setApiUrl("http://fake.test");
  // refresh: his session is asked anew now, as the app does when its access token has ended.
  window.__server = { set, asked, session, refresh: async () => { await refresh(); return true; }, state: () => state };
  return window.__server;
}
export const forgetViewerServer = () => localStorage.removeItem(KEY);
