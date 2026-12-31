// A server inside the page for the owner who may only look (Edge tests): it signs him in, lists his shops and gives their
// records page by page, so his shops load as they do on a phone. What it does can be changed while the app runs
// (window.__server.set) and is kept over a reload (localStorage).
import { returnRecord, returnUndoRecord } from "../../src/pos/returns/returnRecord.js";
import { toWire } from "../../src/sync/wire.js";
import { refresh, setApiUrl, setAuthFetch } from "../../src/sync/auth.js";
import { debt, openingCredit, person, product, sale, saleLine, saleReversal, stockEvent } from "./builders.js";
import { createFakeServer } from "./fakeServer.js";

const KEY = "viewer-server";
export const SHOP_NAMES = ["Madina", "Kwabena Ofori-Atta and Daughters Wholesale Provisions", "Osu", "Adenta", "Tema", "Kasoa"];
const LONG_PERSON = "Nana Akosua Agyeiwaa Boatemaa Owusu-Ansah";
const LONG_ITEM = "Bridgestone Dueler H/T 840 All-Terrain Tyre 265/65R17 Reinforced";
const hex = (n, length) => n.toString(16).padStart(length, "0");
const idOf = (shop, kind, n) => `0193a8c0-${hex(shop + 1, 4)}-7000-8${hex(kind, 3)}-${hex(n, 12)}`;
export const viewerShopId = (shop) => idOf(shop, 0, 0);

const START = {
  shops: 2, profit: true, offline: false, delay: 0, pageSize: 500,
  // items of each shop; big: the first shop sells for ₵1,234,567.00; costless: the shops whose items have no cost.
  items: 12, big: true, costless: [], empty: false,
  // cost: what one of every item cost. costsSent: the costs are in the records also without the profit switch.
  cost: 300, costsSent: false,
  // many: so many sales of 3 lines more in the first shop, over 200 days (viewerFirstLoadEdge.test.js).
  // hold: no page is given until it is let go.
  many: 0, hold: false,
  // Undone and changed. each: a row of every kind in the first shop; changeRows: so many price changes in every shop;
  // oldServer: the calls for it are not there. switched: his own events, [kind, minutes ago].
  each: false, changeRows: 0, oldServer: false, switched: [],
  // The pages of these shops do not come: after this many pages of a shop nothing is answered.
  stopAfter: null, stopShop: null
};

function recordsOf(shop, { at, items, big, costless, empty, cost: costOfOne, many, each }) {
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
  for (let n = 0; shop === 0 && n < many; n += 1) {
    const lines = [0, 1, 2].map((offset) => products[(n * 3 + offset) % products.length]).map(({ id, name }) => saleLine({ productId: id, name, quantity: 1, unitPricePesewas: 500, cost }, { saved: true }));
    events.push(["transactions", kept(sale({ id: idOf(shop, 7, n), amountPesewas: 1_500, items_json: JSON.stringify(lines) }), 60 + ((many - n) * 200 * 1_440) / many)]);
  }
  const who = kept(person({ id: idOf(shop, 5, 0), name: LONG_PERSON, phone: "0244123456" }), 40);
  const owed = kept(debt({ id: idOf(shop, 6, 0), amountPesewas: 12_345_600 }, who), 40);
  things.push(["customers", who], ["debts", owed]);
  events.push(["transactions", kept(openingCredit(owed, { id: idOf(shop, 6, 1) }), 40)]);
  if (each && shop === 0) {
    // One of every row Undone and changed makes from records, and a stock expense whose lines have no price.
    const money = (n, type, fields, minutes) => ["transactions", kept({ id: idOf(shop, 8, n), type, customerId: who.id, customer_name: LONG_PERSON, payment_method: "cash", items_json: "[]", note: "", ...fields }, minutes)];
    const stock = (n, productIndex, quantity, fields, minutes) => ["stockEvents", kept({ ...stockEvent({ id: idOf(shop, 9, n), productId: products[productIndex].id, quantity }), ...fields }, minutes)];
    // Two of one sale came back, one after the other; the second return was undone.
    const sold = kept(sale({
      id: idOf(shop, 8, 10), amountPesewas: 246_913_400, customerId: who.id, customer_name: LONG_PERSON, receipt_no: "2612-00042",
      items_json: JSON.stringify([saleLine({ productId: products[3].id, name: LONG_ITEM, quantity: 2, unitPricePesewas: 123_456_700, cost }, { saved: true })])
    }), 31);
    const back = (n, minutes) => kept({
      id: idOf(shop, 8, n),
      ...returnRecord({ sale: sold, paidBackPesewas: 123_456_700, paidBackMethod: "cash", lines: [{ lineIndex: 0, productId: products[3].id, quantityMilli: 1_000, refundPesewas: 123_456_700, destination: "shelf" }] })
    }, minutes);
    const undone = back(12, 12);
    events.push(["transactions", sold], ["transactions", back(11, 12.5)], ["transactions", undone],
      ["transactions", kept({ id: idOf(shop, 8, 13), ...returnUndoRecord({ returned: undone }) }, 1)]);
    events.push(
      money(0, "income_reversal", { collectionType: "debt_collection_reversal", reversalOfCollectionId: idOf(shop, 8, 90), amountPesewas: 123_456_700, total_amount: 123_456_700 }, 3),
      money(1, "debt_adjustment", { debtId: owed.id, previousBalancePesewas: 123_456_700, newBalancePesewas: 123_400_000, deltaPesewas: 0, signedAmountPesewas: 0, amountPesewas: 0, total_amount: 0, reasonCode: "wrong_amount", reasonNote: "" }, 6),
      stock(1, 0, 50, { unitCostPesewas: cost }, 30), stock(2, 0, -50, { reversalOf: idOf(shop, 9, 1) }, 8), stock(3, 0, 45, { correctionOf: idOf(shop, 9, 1), unitCostPesewas: cost }, 8),
      stock(4, 1, 20, { unitCostPesewas: cost }, 30), stock(5, 1, -20, { reversalOf: idOf(shop, 9, 4) }, 9),
      stock(6, 2, 7, { unitCostPesewas: 98_700 }, 30), stock(7, 2, -7, { reversalOf: idOf(shop, 9, 6) }, 10), stock(8, 2, 7, { correctionOf: idOf(shop, 9, 6), unitCostPesewas: 98_800 }, 10),
      stock(9, 1, -2, { kind: "count", countedQuantityMilli: 59_000, reason: "damaged" }, 11),
      ["transactions", kept({ id: idOf(shop, 8, 2), type: "expense", category: "stock", amountPesewas: 7_700, paidAmountPesewas: 7_700, payment_method: "cash", note: "", items_json: JSON.stringify([{ productId: products[0].id, name: products[0].name, quantityMilli: 3_000, unit: "piece" }]) }, 7)]
    );
  }
  return { things, events };
}

// What `changes` answers for a shop: with `each` one of every kind, else so many as `changeRows` says, spread over the
// days of this month so far.
function changesOf(shop, { at, each, changeRows }) {
  const row = (n, kind, minutes, fields = {}) => ({
    n, kind, thing: "item", thingId: idOf(shop, 1, 0), name: LONG_ITEM, levelName: null, old: null, new: null, byId: "owner-1", byName: "Kofi Asante",
    at: Math.round(at - minutes * 60_000), receivedAt: Math.round(at - minutes * 60_000), ...fields
  });
  if (changeRows) {
    const monthStart = new Date(new Date(at).getFullYear(), new Date(at).getMonth(), 1).getTime();
    const step = (at - monthStart) / 60_000 / (changeRows + 1);
    return Array.from({ length: changeRows }, (_, index) => row(index + 1, "price", (changeRows - index) * step, { name: `Item ${index + 1}`, old: 100 + index, new: 200 + index }));
  }
  if (!each || shop !== 0) return [];
  return [
    row(1, "price", 20, { old: 125_000, new: 110_000 }), row(2, "level_price", 19, { levelName: "Wholesale", old: 123_456_700, new: 123_400_000 }),
    row(3, "level_price", 18, { levelName: "Wholesale", new: 95_000 }), row(4, "cost", 17, { old: 98_700, new: 98_800 }),
    row(5, "deleted", 16), row(6, "deleted", 15, { thing: "customer", name: LONG_PERSON }), row(7, "restored", 14), row(8, "renamed", 13)
  ];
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
  let ownMs = 0; // What the server's own work took: a timing test takes it off.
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
    asked.push({ call: `${init.method} ${pathname}`, shopId: searchParams.get("shopId"), token: Boolean(init.headers?.authorization), at: Math.round(performance.now()) });
    if (state.offline) throw new TypeError("Failed to fetch");
    if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay));
    // The owner removed him or blocked his phone: { error, ... }, the answer to everything.
    if (state.lost) return reply(403, state.lost);
    if (pathname === "/v1/auth/login" || pathname === "/v1/auth/refresh") return reply(200, session());
    const [, about, what] = /^\/v1\/shops\/([^/]+)\/(changes|people)$/.exec(pathname) ?? [];
    if (!state.oldServer && what === "people") return reply(200, [{ id: "owner-1", name: "Kofi Asante", role: "owner", removed: false }]);
    if (!state.oldServer && what === "changes") {
      const after = Number(searchParams.get("after"));
      const all = changesOf(SHOP_NAMES.findIndex((_, shop) => viewerShopId(shop) === about), state);
      const changes = all.filter(({ n, kind }) => n > after && (state.profit || state.costsSent || kind !== "cost")).slice(0, 25);
      const next = changes.at(-1)?.n ?? after;
      return reply(200, { changes, next, hasMore: all.some(({ n }) => n > next) && changes.length > 0 });
    }
    if (!state.oldServer && pathname === "/v1/viewer-events") {
      return reply(200, state.switched.map(([kind, minutes], index) => ({ id: `event-${index}`, viewerId: "u-1", viewerName: "Kwame Mensah", kind, byName: "Kofi Asante", at: state.at - minutes * 60_000 })));
    }
    if (pathname !== "/v1/sync/pull") return reply(404, { error: "not_found" });
    const shopId = searchParams.get("shopId");
    pages[shopId] = (pages[shopId] ?? 0) + 1;
    if (state.stopAfter !== null && shopId === viewerShopId(state.stopShop ?? 0) && pages[shopId] > state.stopAfter) return new Promise(() => {});
    while (state.hold) await new Promise((resolve) => setTimeout(resolve, 20));
    const from = performance.now();
    const page = server.pull({ shopId, since: Number(searchParams.get("since") ?? 0), limit: Math.min(state.pageSize, Number(searchParams.get("limit") ?? 500)), role: state.profit || state.costsSent ? "owner" : "viewer" });
    // The same server after a reload.
    const text = JSON.stringify({ ...page, serverEpoch: "viewer-epoch" });
    ownMs += performance.now() - from;
    return { ok: true, status: 200, text: async () => text };
  });
  await setApiUrl("https://fake.test");
  // refresh: his session is asked anew now, as the app does when its access token has ended.
  window.__server = { set, asked, session, refresh: async () => { await refresh(); return true; }, state: () => state, ownMs: () => ownMs };
  return window.__server;
}
export const forgetViewerServer = () => localStorage.removeItem(KEY);
