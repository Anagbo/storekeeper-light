import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Tracker step 30a, the wide screens inventory: pictures and measures of every screen and sheet a person can reach, in an
// empty shop and in a shop with data, at 1024, 1280 and 1920 and once at 360. It checks nothing: a screen it cannot open
// becomes a line that says why. It runs only when it is asked for, from the repo folder:
//   WIDE_INVENTORY=1                 all of it (about half an hour); --test-name-pattern "part 2" runs one part
//   WIDE_INVENTORY_ONLY=<regex>      only the screens whose "<number> <name> <shop>" matches
//   WIDE_INVENTORY_OUT=<folder>      the folder under agent-handoff (wide-shots when it is not given)
//   WIDE_INVENTORY_WINDOWS=1280x720  only these window sizes (several with commas), and the pictures show the window as it is,
//                                    not the whole page: what is in view without scrolling
//   WIDE_INVENTORY_FULL=1            with WIDE_INVENTORY_WINDOWS: the whole page after all
// Pictures: agent-handoff/wide-shots/<screen number>-<short name>-<shop>-<width>.png, and measures.jsonl with one line for
// each picture; details/<picture>.txt has every control, small text, heading and bar of it. Neither is committed.
// The final visual sweep (tracker step 30b) is parts 1 to 4 at 340x667,360x740,1280x720,1024x768 with FULL, then part 6 (what a
// still picture cannot show: chips that move, late rows, the colours at the start; points.txt) and part 7 (many pictures on one sheet).
const skip = process.env.WIDE_INVENTORY !== "1" ? "set WIDE_INVENTORY=1 to take the pictures" : browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const ONLY = process.env.WIDE_INVENTORY_ONLY ? new RegExp(process.env.WIDE_INVENTORY_ONLY) : null;
const OUT = fileURLToPath(new URL(`../agent-handoff/${process.env.WIDE_INVENTORY_OUT ?? "wide-shots"}/`, import.meta.url));
const LINES = join(OUT, "measures.jsonl");
const WINDOWED = (process.env.WIDE_INVENTORY_WINDOWS ?? "").split(",").filter(Boolean).map((size) => size.split("x").map(Number));
const FULL = !WINDOWED.length || process.env.WIDE_INVENTORY_FULL === "1";
const HEIGHTS = { 340: 667, 360: 740, 1024: 768, 1280: 800, 1920: 1080, ...Object.fromEntries(WINDOWED) };
const WIDE = WINDOWED.length ? WINDOWED.map(([width]) => width).filter((width) => width >= 768) : [1280, 1024, 1920];
const PHONE = WINDOWED.length ? WINDOWED.map(([width]) => width).filter((width) => width < 768) : [360];
const TALLEST = 5000;
const STEP_MS = 7_000;
const SHOP = "Ama’s Provision Store";

// ---------- The shops ----------

const START = `localStorage.clear(); sessionStorage.clear();
  const shopId = await openFreshShop();
  await (await import("./src/db/shops.js")).saveShopName(${JSON.stringify(SHOP)});
  await setPreference("hideAmounts", false);
  await setPreference("sellMode", "items");
  const { appDb, getDevice } = await import("./src/db/appDb.js");
  // What the fake server of EACH_LOAD answers with; kept for the tab, so a reload still has it.
  const server = (values) => sessionStorage.setItem("inventoryServer", JSON.stringify(values));`;

// A signed-in session of a connected shop. others: the salespersons of the shop.
const SIGNED_IN = ({ role = "owner", others = true, shared = false } = {}) => `
  const me = ${JSON.stringify(role === "owner" ? { userId: "owner-1", name: "Ama Mensah" } : { userId: "u-2", name: "Kofi Boateng" })};
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 9e8, userId: me.userId, role: "${role}", shopIds: [shopId], phone: "+233244123456", name: me.name });
  await rememberShopAccounts([shopId], { userId: me.userId, role: "${role}" }, { replace: true });
  await (await import("./src/sync/connection.js")).rememberConnectedShops([shopId]);
  await (await import("./src/sync/auth.js")).setApiUrl("http://fake.test");
  server({ me, role: "${role}", shopIds: [shopId], deviceId: (await getDevice()).deviceId, others: ${others}, shared: ${shared} });
  await db.syncState.put({ key: "staffNames", staff: [{ userId: "owner-1", name: "Ama Mensah" }${others ? `, { userId: "u-2", name: "Kofi Boateng" }, { userId: "u-3", name: "Akosua Frimpong" }` : ""}] });
  await db.outbox.clear();`;

// 14 items with deliveries, 93 sales of the last 30 days, 7 people who owe, 4 suppliers, spending of every kind.
const RECORDS = `
  const { recordStockArrived, recordStockAdjust } = await import("./src/db/stock.js");
  const { recordDebtCollection } = await import("./src/db/debts.js");
  const DAY = 86400000;
  const midnight = new Date().setHours(0, 0, 0, 0);
  // Today's records are before now, also just after midnight.
  const at = (back, step) => back === 0 ? Math.max(midnight + step * 1000, Date.now() - (6 - step) * 1200000) : midnight - back * DAY + (8 + step * 2) * 3600000;
  const day = (offset) => { const d = new Date(midnight + offset * DAY + DAY / 2); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-"); };
  const items = [];
  for (const [name, price, cost, unit, arrived, low] of [
    ["Rice 5kg", 9500, 7800, "piece", 60, 5], ["Sugar", 1800, 1450, "kg", 80, 10], ["Milo 400g", 4200, 3500, "piece", 40, 5],
    ["Bread", 1500, 1200, "piece", 90, 10], ["Coca-Cola 500ml", 800, 600, "bottle", 120, 12], ["Cooking oil 1L", 3600, 3000, "bottle", 35, 5],
    ["Tomato paste", 550, 400, "piece", 100, 12], ["Key soap", 1200, 950, "piece", 50, 6], ["Eggs (crate)", 5500, 4700, "piece", 30, 4],
    ["Indomie chicken", 450, 340, "piece", 150, 20], ["Ideal milk", 900, 720, "piece", 70, 10], ["Perfumed rice long grain 25kg", 42000, 36500, "piece", 9, 2]
  ]) {
    items.push({ ...(await createProduct({ name, pricePesewas: price, costPricePesewas: cost, stock: { trackStock: true, unit, lowStockAtMilli: low * 1000, countedQuantityMilli: null } })), price, cost, arrived, unit });
  }
  await createProduct({ name: "Phone card", pricePesewas: 500 });
  await createProduct({ name: "Candles" });
  const deliver = (list, back, share) => recordStockArrived({ now: at(back, 0), lines: list.map((item) => ({ productId: item.id, quantityMilli: Math.max(1, Math.round(item.arrived * share)) * 1000, unitCostPesewas: item.cost })) });
  await deliver(items, 31, 1);
  await deliver(items.slice(0, 5), 9, 0.5);
  for (let back = 30; back >= 0; back -= 1) {
    for (let step = 1; step <= 3; step += 1) {
      const lines = [items[(back * 3 + step) % 11], items[(back + step * 4) % 11]].filter((item, index, all) => all.indexOf(item) === index).map((item, index) => {
        const units = index === 0 && back % 3 === 0 ? 2 : 1;
        return { productId: item.id, name: item.name, unit: item.unit, quantityMilli: units * 1000, unitPricePesewas: item.price, total_amount: units * item.price };
      });
      const amountPesewas = lines.reduce((sum, line) => sum + line.total_amount, 0);
      const momo = step === 2;
      await recordCashSale({
        amountPesewas, saleItems: lines, now: at(back, step), cashReceivedPesewas: momo ? 0 : amountPesewas, momoReceivedPesewas: momo ? amountPesewas : 0,
        ...(momo && { parts: [{ paymentMethod: "momo", amountPesewas, verification: "merchant_confirmed" }] })
      });
    }
  }
  await recordStockAdjust({ productId: items[8].id, signedQuantityMilli: -2000, reason: "damaged", now: at(4, 2) });
  for (const [name, phone, amountPesewas, due, back, creditReason] of [
    ["Kofi Mensah", "0208765432", 34500, -21, 40, "Rice"], ["Kwabena Asamoah-Boateng", "0551234567", 128000, -6, 25, "Provisions"],
    ["Ama Boateng", "0244123456", 25000, -2, 18, "Sugar and milk"], ["Esi Owusu", "0271112223", 9000, 1, 9, "Bread"],
    ["Yaw Darko", "", 6750, 12, 6, "Soap"], ["Akosua Agyeman", "0501239876", 4200, null, 3, "Eggs"], ["Nana Yeboah", "0247654321", 3600, 5, 0, "Cooking oil"]
  ]) await recordCreditSale({ name, phone, amountPesewas, dueDate: due === null ? "" : day(due), creditReason, now: at(back, 4) });
  const kofi = (await db.debts.toArray()).find((debt) => debt.amountPesewas === 34500);
  await recordDebtCollection({ debtId: kofi.id, parts: [{ paymentMethod: "cash", amountPesewas: 5000 }], now: at(2, 5) });
  await recordDebtCollection({ debtId: kofi.id, parts: [{ paymentMethod: "cash", amountPesewas: 2000 }], now: at(0, 4) });
  for (const [name, phone, amountPesewas, payBy, back] of [
    ["Kofi Wholesale", "0244999888", 185000, day(-4), 20], ["Makola Rice Traders", "0209998887", 96000, day(2), 12],
    ["Nana Akosua Frimpomaa Distributors", "", 42500, day(16), 8], ["Tema Cold Store", "0261234567", 13000, "", 0]
  ]) await recordExpense({ amountPesewas, paidAmountPesewas: 0, category: "stock", newSupplier: { name, phone }, payBy, paidWith: "cash", now: at(back, 5) });
  for (const [category, amountPesewas, back] of [["transport", 3500, 0], ["utilities", 2000, 0], ["transport", 4000, 3], ["rent", 60000, 15], ["other", 1500, 7], ["transport", 2500, 21]]) {
    await recordExpense({ amountPesewas, paidAmountPesewas: amountPesewas, category, paidWith: "cash", now: at(back, 5) });
  }
  // Three people sold.
  const sellers = ["owner-1", "u-2", "u-3"];
  let turn = 0;
  await db.transactions.toCollection().modify((sale) => { sale.soldBy = sellers[turn % 3]; turn += 1; });
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("momoReceivingNetwork", "MTN");`;

// After SIGNED_IN: the plan's answer, so Settings has every Preferences row (Colours and Excel look too). look: the shop's palette.
const ALL = JSON.parse(readFileSync(new URL("./fixtures/contract/capabilities.json", import.meta.url), "utf8")).capabilities;
const PLAN = (look = null) => `
  const plan = { capabilities: ${JSON.stringify(ALL)}, limits: {}, planCapabilities: ${JSON.stringify(ALL)}, planId: "any" };
  await appDb.meta.put({ ...(await appDb.meta.get("auth")), ...plan });
  await rememberShopAccounts([shopId], { ...me, role: "owner", ...plan }, { replace: true });
  sessionStorage.setItem("inventoryServer", JSON.stringify({ ...JSON.parse(sessionStorage.getItem("inventoryServer")), plan }));
  ${look ? `await db.shop.update(shopId, { appPalette: ${JSON.stringify(look)} });` : ""}`;

// After RECORDS: the longest names and an amount of seven figures.
const LONG = `
  await createProduct({ name: "Golden Tree premium dark chocolate bar 100g, box of 24 pcs", pricePesewas: 24000, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 2000, countedQuantityMilli: 12000 } });
  await createProduct({ name: "Generator 15 kVA", pricePesewas: 123456700 });
  await recordCreditSale({ name: "Nana Akosua Frimpomaa Asamoah-Boateng", phone: "0245556667", amountPesewas: 123456700, dueDate: day(-3), creditReason: "Generator", now: at(9, 4) });
  await recordCreditSale({ name: "Abena Serwaa Konadu-Yiadom Oppong", phone: "", amountPesewas: 4500, dueDate: day(2), creditReason: "Milo", now: at(1, 4) });
  const second = await (await import("./src/db/shops.js")).createShop("Nana Akosua Frimpomaa Provisions and Wholesale, Adum");`;

const CONNECTED_NO_SESSION = `await (await import("./src/sync/connection.js")).rememberConnectedShops([shopId]);`;
const SHARED_SELLERS = `await (await import("./src/sync/sellerList.js")).writeStoredSellers(db, { shared: true, sellers: [
    { userId: "c3", name: "Kofi Boateng", pinSet: true, salt: "AQIDBAUGBwgJCgsMDQ4PEA==", hash: "Lxzb3W3RugthZCLfRdjrGHqveXcdTKUHQLmbZARY/+A=", pinVersion: 1, iterations: 20000 },
    { userId: "c4", name: "Akosua Frimpong", pinSet: false }
  ] });`;
const REFUSED = `await db.syncRejected.add({ recordId: "sig-1", table: "signatures", reason: "conflict", at: Date.now() });`;
const LOST = (reason) => `${START}
  ${SIGNED_IN({ role: "salesperson" })}
  await appDb.meta.put({ key: "accessLost", reason: "${reason}", shopId, shopName: ${JSON.stringify(SHOP)}, userId: "u-2", at: Date.now() });`;

// A seed that fails says so on the page: the helper only sees that the app never started.
const kept = (seeds) => Object.fromEntries(Object.entries(seeds).map(([name, body]) => [name, `try {\n${body}\n} catch (error) { document.body.append("SEED FAILED: " + [error?.name, error?.message ?? error, error?.stack].join(" ")); throw error; }`]));
const SEEDS = kept({
  empty: START,
  data: `${START}\n${RECORDS}\n${SIGNED_IN()}`,
  // Special shops: named after what they add to the two above.
  emptyfirst: `${START}\nawait setPreference("posSetupCompleted", false);`,
  emptysigned: `${START}\n${SIGNED_IN({ others: false })}`,
  dataseller: `${START}\n${RECORDS}\n${SIGNED_IN({ role: "salesperson" })}`,
  emptyseller: `${START}\n${SIGNED_IN({ role: "salesperson" })}`,
  datashared: `${START}\n${RECORDS}\n${SIGNED_IN({ role: "salesperson", shared: true })}\n${SHARED_SELLERS}`,
  datatwo: `${START}\n${RECORDS}
  const second = await (await import("./src/db/shops.js")).createShop("Adum shop");
  ${SIGNED_IN().replaceAll("[shopId]", "[shopId, second.id]")}`,
  datalong: `${START}\n${RECORDS}\n${LONG}\n${SIGNED_IN().replaceAll("[shopId]", "[shopId, second.id]")}`,
  dataplan: `${START}\n${RECORDS}\n${SIGNED_IN()}\n${PLAN()}`,
  datateal: `${START}\n${RECORDS}\n${SIGNED_IN()}\n${PLAN("teal")}`,
  datasignedout: `${START}\n${RECORDS}\n${CONNECTED_NO_SESSION}\nawait rememberShopAccounts([shopId], { userId: "owner-1", role: "owner" }, { replace: true });
  await (await import("./src/sync/auth.js")).setApiUrl("http://fake.test");
  await (await import("./src/db/rememberedOwner.js")).rememberOwner({ id: shopId, name: ${JSON.stringify(SHOP)}, country: "GH" }, { userId: "owner-1", role: "owner", name: "Ama Mensah", phone: "+233244123456", shopIds: [shopId] });
  server({ me: { userId: "owner-1", name: "Ama Mensah" }, role: "owner", shopIds: [shopId], deviceId: "d", login: "invalid_credentials" });`,
  datatemporary: `${START}\n${RECORDS}\n${CONNECTED_NO_SESSION}
  await (await import("./src/sync/auth.js")).setApiUrl("http://fake.test");
  server({ me: { userId: "owner-1", name: "Ama Mensah" }, role: "owner", shopIds: [shopId], deviceId: "d", login: "pin_change_required" });`,
  dataregister: `${START}\n${RECORDS}
  await (await import("./src/sync/auth.js")).setApiUrl("http://fake.test");
  server({ me: { userId: "owner-1", name: "Ama Mensah" }, role: "owner", shopIds: [shopId], deviceId: "d", register: true });`,
  datarefused: `${START}\n${RECORDS}\n${SIGNED_IN()}
  const refused = (await db.transactions.toArray()).find((sale) => sale.type === "sale");
  await db.syncRejected.add({ recordId: refused.id, table: "transactions", reason: "dev_forced_rejection", at: Date.now() });
  ${REFUSED}`,
  dataquestion: `${START}\n${RECORDS}
  (await import("./src/sync/localRecordsQuestion.js")).askLocalRecordsQuestion({ localId: shopId, target: "server-shop", next: null, maxShops: null, shopCount: 1, counts: { items: 14, customers: 7, debts: 7, sales: 93, hasRecords: true } });`,
  dataparked: `${START}\n${RECORDS}
  const shops = await import("./src/db/shops.js");
  const parked = await shops.createShop("");
  await shops.parkShop(parked.id, { items: 12, sales: 34 });
  ${SIGNED_IN({ role: "salesperson" })}`,
  emptyremoved: LOST("removed_from_shop"),
  emptyrevoked: LOST("device_revoked"),
  // The badges of the sidebar (part 5).
  chipwaiting: `${START}\n${SIGNED_IN()}
  await recordCashSale({ amountPesewas: 500 });
  await db.outbox.toCollection().modify({ createdAt: Date.now() - 25 * 60000 });`,
  chipsyncing: `${START}\n${SIGNED_IN()}
  await recordCashSale({ amountPesewas: 500 });
  sessionStorage.setItem("inventoryServer", JSON.stringify({ ...JSON.parse(sessionStorage.getItem("inventoryServer")), sync: "never" }));`,
  chipunreachable: `${START}\n${SIGNED_IN()}
  await recordCashSale({ amountPesewas: 500 });
  sessionStorage.setItem("inventoryServer", JSON.stringify({ ...JSON.parse(sessionStorage.getItem("inventoryServer")), sync: "down" }));`,
  // Records that wait for long and a server that cannot be reached: both warnings of the sidebar at once.
  chipboth: `${START}\n${SIGNED_IN()}
  await recordCashSale({ amountPesewas: 500 });
  await db.outbox.toCollection().modify({ createdAt: Date.now() - 25 * 60000 });
  sessionStorage.setItem("inventoryServer", JSON.stringify({ ...JSON.parse(sessionStorage.getItem("inventoryServer")), sync: "down" }));`,
  chipnotsent: `${START}\n${SIGNED_IN()}\n${REFUSED}`,
  // The tallest sidebar: a signed-in owner of two shops with Not sent.
  chipworst: `${START}
  const second = await (await import("./src/db/shops.js")).createShop("Adum shop");
  ${SIGNED_IN().replaceAll("[shopId]", "[shopId, second.id]")}\n${REFUSED}`,
  // The owner's own phone, signed out: it still knows the owner, so every owner row shows.
  chipsignin: `${START}\n${CONNECTED_NO_SESSION}\nawait rememberShopAccounts([shopId], { userId: "owner-1", role: "owner" }, { replace: true });`,
  chipoffline: `${START}\n${SIGNED_IN()}\nsessionStorage.setItem("inventoryOffline", "1");`,
  chiplocked: `${START}\n${SIGNED_IN()}
  await appDb.meta.put({ key: "ownerLock", userId: "owner-1", salt: "AAAA", hash: "AAAA", iterations: 1, locked: true, tries: { count: 0, lockedUntil: 0 } });`
});

// On every load: the fake server (from what the seed kept), the writers used between steps, and the screen a reload starts on.
const EACH_LOAD = `
  if (sessionStorage.getItem("inventoryOffline")) Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  const realFetch = window.fetch.bind(window);
  const never = () => new Promise(() => {});
  window.fetch = async (url, init = {}) => {
    const kept = sessionStorage.getItem("inventoryServer");
    if (!String(url).startsWith("http://fake.test")) return realFetch(url, init);
    const { me, role, shopIds, deviceId, others, shared, sync, login, register, plan } = JSON.parse(kept ?? "{}");
    const path = new URL(url).pathname.replace("/v1", "");
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const session = { accessToken: "a", accessExpiresAt: Date.now() + 9e5, refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 9e8, userId: me?.userId, role, shopIds, name: me?.name, deviceId, needsRecoveryCode: false, ...plan };
    if (path.startsWith("/sync")) {
      if (sync === "never") return never();
      if (sync === "down") throw new TypeError("Failed to fetch");
      return json(404, { error: "not_found" });
    }
    if (path === "/auth/refresh") return json(200, session);
    if (path === "/auth/login") return json(login === "pin_change_required" ? 403 : 401, { error: login ?? "invalid_credentials" });
    if (path === "/auth/register-shop" && register) return json(201, { ...session, recoveryCode: "K7MQ-4XPD-9TWE" });
    const people = others ? [
      { userId: "u-2", name: "Kofi Boateng", phone: "+233208765432", role: "salesperson", devices: [{ id: "d-2", name: "Samsung A14", lastSeenAt: Date.now() - 60000, revokedAt: null }] },
      { userId: "u-3", name: "Akosua Frimpong", phone: "+233501112223", role: "salesperson", devices: [] }
    ] : [];
    if (/^\\/shops\\/[^/]+\\/staff$/.test(path)) return json(200, [{ userId: "owner-1", name: "Ama Mensah", phone: "+233244123456", role: "owner", devices: [] }, ...people]);
    if (path.endsWith("/sellers")) return json(200, { shared: true, sellers: people.map(({ userId, name }, index) => ({ userId, name, pinSet: index === 0 })) });
    if (path === "/devices") return json(200, [
      { id: deviceId, name: "Tecno Spark 10", lastSeenAt: Date.now(), revokedAt: null, users: [{ userId: "owner-1", userName: "Ama Mensah", role: "owner" }] },
      ...people.slice(0, 1).map((person) => ({ ...person.devices[0], shared: true, users: [{ userId: person.userId, userName: person.name, role: "salesperson" }] }))
    ]);
    return json(404, { error: "not_found" });
  };
  window.__inventory = { pref: (key, value) => setPreference(key, value).then(() => true) };
  const startOn = sessionStorage.getItem("inventoryRoute");
  sessionStorage.removeItem("inventoryRoute");
  if (startOn) (await import("./src/sync/signInFlow.js")).setStartRoute(JSON.parse(startOn));
`;

// ---------- What is measured ----------

// The page's parts: the topmost open dialog, else the screen.
const MEASURE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const words = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const name = (el) => (el.getAttribute("aria-label") || words(el)).slice(0, 60);
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" && !el.closest(".sr-only, [inert]");
  const round = Math.round;
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom), width: round(r.width), height: round(r.height) }; };
  const dialog = [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].filter(shown).at(-1) ?? null;
  const lost = document.querySelector("[data-access-lost]");
  const main = [...document.querySelectorAll("main")].find(shown);
  const scope = dialog ?? lost ?? main;
  const wide = innerWidth >= 768;
  const area = document.querySelector("[data-page-area]");
  const areaBox = area ? box(area) : { left: 0, right: innerWidth, top: 0, bottom: innerHeight, width: innerWidth, height: innerHeight };

  const all = [...scope.querySelectorAll("*")].filter(shown);
  const isLeaf = (el) => el.matches("button, input, select, textarea, svg, img, canvas") || [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
  const isCard = (el) => { const s = getComputedStyle(el); return (s.borderTopWidth !== "0px" && s.borderLeftWidth !== "0px") || (s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "rgb(255, 255, 255)"); };
  // A line of words is as wide as its words, not as its box.
  const inkBox = (el) => {
    if (el.matches("button, input, select, textarea, svg, img, canvas")) return el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect();
  };
  const header = scope.querySelector("[data-header-bar]");
  const inBody = (el) => !header || !header.contains(el);
  const leaves = all.filter((el) => isLeaf(el) && inBody(el)).map(inkBox).filter((r) => r.width > 0 && r.height > 0);
  const cards = all.filter((el) => inBody(el) && isCard(el)).map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  const boxes = [...leaves, ...cards];
  const left = Math.max(0, Math.min(...boxes.map((r) => r.left)));
  const right = Math.min(innerWidth, Math.max(...boxes.map((r) => r.right)));
  const content = boxes.length ? { left: round(left), right: round(right), width: round(right - left) } : { left: 0, right: 0, width: 0 };

  // How much of the page area on the first screen has a card or words in it (cells of 16px).
  const cell = 16;
  let used = 0, cells = 0;
  for (let y = areaBox.top + cell / 2; y < Math.min(areaBox.bottom, innerHeight); y += cell) {
    for (let x = areaBox.left + cell / 2; x < areaBox.right; x += cell) {
      cells += 1;
      if (boxes.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) used += 1;
    }
  }

  const panel = scope.querySelector("[data-task-column]");
  const title = header ? words(header.querySelector("h1") ?? header) : words([...document.querySelectorAll("main h1")].find(shown) ?? { textContent: "" });
  const type = dialog ? "other: dialog"
    : lost ? "other: full screen"
    : panel ? "task_column"
    : scope.querySelector("[data-items-detail], [data-owed-detail], [data-settings-list]") && wide ? "list_with_detail"
    : wide && scope.querySelector("[data-home-row-1], [data-block='money-in']") ? "dashboard"
    : wide && scope.querySelector("[data-wide-header]") ? "dashboard"
    : wide && scope.querySelector("[data-wide-table]") ? "other: full-width table"
    : wide && scope.querySelector("[data-sell-wide], [data-sell-items-wide]") ? "other: sell in two parts"
    : wide && scope.querySelector("[data-auth-column]") ? "phone column (480px form, no panel)"
    : !wide ? "phone"
    : content.width <= 720 ? "phone column"
    : "other";

  const isBack = (el) => /^Back$/.test((el.getAttribute("aria-label") || words(el)).trim());
  const back = [...scope.querySelectorAll("button")].find((el) => shown(el) && isBack(el));
  const place = (b) => {
    const x = (b.left + b.right) / 2, y = (b.top + b.bottom) / 2;
    const across = (x - areaBox.left) / areaBox.width, down = (y - areaBox.top) / areaBox.height;
    return (down < 0.33 ? "top" : down < 0.67 ? "middle" : down <= 1 ? "bottom" : "below the fold") + " " + (across < 0.36 ? "left" : across < 0.64 ? "centre" : "right");
  };
  const mains = all.filter((el) => el.matches("button, a[href]") && (el.getAttribute("data-look") === "main" || /(^|\\s)bg-primary(\\s|$)/.test(el.className)));
  const main1 = mains.map((el) => {
    const b = box(el);
    // The empty height between the button and the nearest thing over it in its own column.
    const over = leaves.filter((r) => r.bottom <= b.top + 1 && r.right > b.left && r.left < b.right).map((r) => r.bottom);
    return { label: name(el), where: place(b), ...b, disabled: el.disabled === true, emptyAbove: over.length ? round(b.top - Math.max(...over)) : null };
  });

  const lines = (el) => { const tops = new Set(); const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = walk.nextNode(); n; n = walk.nextNode()) { if (!n.textContent.trim() || n.parentElement.closest(".sr-only")) continue; const range = document.createRange(); range.selectNodeContents(n); for (const r of range.getClientRects()) if (r.width > 0) tops.add(round(r.top / 6)); } return tops.size; };
  const cut = all.filter((el) => isLeaf(el) && !el.matches("input, svg") && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && getComputedStyle(el).overflowX !== "visible").map(name);
  const outside = all.filter((el) => isLeaf(el)).filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && (r.right > innerWidth + 1 || r.left < (wide && !dialog ? areaBox.left : 0) - 1); }).map(name);
  const buttons = all.filter((el) => el.matches("button"));

  const nav = document.querySelector("[data-side-nav]");
  return {
    title, dialogTitle: dialog ? words(dialog.querySelector("h1, h2") ?? { textContent: "" }) : null, type,
    contentWidth: content.width, contentLeft: content.left, contentRight: content.right,
    contentShare: round(content.width / innerWidth * 100), pageArea: areaBox.width, shareOfPageArea: round(content.width / areaBox.width * 100),
    usedAreaFirstScreen: round(used / Math.max(1, cells) * 100), panelWidth: panel ? box(panel).width : null, whitePanel: Boolean(panel),
    back: Boolean(back), backWhere: back ? place(box(back)) : null,
    mainAction: main1[0] ?? null, mainActions: main1.length, otherMainActions: main1.slice(1, 6).map(({ label, where }) => label + " (" + where + ")"),
    overflow: { page: document.documentElement.scrollWidth - innerWidth, area: area ? area.scrollWidth - area.clientWidth : 0, outside: outside.slice(0, 6) },
    pageScrolls: area ? area.scrollHeight - area.clientHeight : 0,
    cut: cut.slice(0, 8), twoLineButtons: buttons.filter((el) => el.querySelectorAll("*").length < 6 && lines(el) > 1).map(name).slice(0, 8),
    actionBars: all.filter((el) => el.matches("[data-action-bar]")).map((el) => ({ kind: el.getAttribute("data-action-bar"), ...box(el), buttons: [...el.querySelectorAll("button")].map((button) => name(button) + " " + box(button).width) })),
    widestButton: buttons.length ? buttons.map((el) => ({ label: name(el), width: box(el).width })).sort((a, b) => b.width - a.width)[0] : null,
    sidebar: nav ? (${`(nav) => {
      const scroller = nav.querySelector("[data-side-scroll]");
      const account = nav.querySelector("[data-menu-account]");
      const status = [...nav.querySelectorAll("[role=status]")].at(-1);
      const s = scroller.getBoundingClientRect();
      const n = nav.getBoundingClientRect();
      const before = scroller.scrollLeft;
      scroller.scrollLeft = 999;
      const canGoSideways = scroller.scrollLeft;
      scroller.scrollLeft = before;
      const parts = [...nav.querySelectorAll("button, span, p")].filter((el) => shown(el) && !el.closest(".sr-only"));
      const hidden = (el) => { const r = el.getBoundingClientRect(); return el.closest("[data-side-scroll]") && r.bottom > s.bottom + 1; };
      const cutLine = (el) => { const r = el.getBoundingClientRect(); return el.closest("[data-side-scroll]") && r.top < s.bottom - 1 && r.bottom > s.bottom + 1; };
      return {
        mode: nav.getAttribute("data-side-nav"), left: round(n.left), width: round(n.width), height: round(n.height),
        scrollbar: scroller.offsetWidth - scroller.clientWidth, sideways: scroller.scrollWidth - scroller.clientWidth, canGoSideways,
        scrollsDownBy: scroller.scrollHeight - scroller.clientHeight, statusHiddenBy: status ? Math.max(0, round(status.getBoundingClientRect().bottom - s.bottom)) : null,
        belowTheFold: parts.filter((el) => hidden(el) && isLeaf(el)).map(name).slice(0, 12), cutThrough: parts.filter((el) => cutLine(el) && isLeaf(el)).map(name).slice(0, 6),
        outside: parts.filter((el) => { const r = el.getBoundingClientRect(); return r.left < n.left - 1 || r.right > n.right + 1; }).map(name).slice(0, 6),
        cutWords: parts.filter((el) => isLeaf(el) && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && getComputedStyle(el).overflowX !== "visible").map(name).slice(0, 6),
        rows: [...nav.querySelectorAll("[data-side-row], [data-side-toggle], [data-sync-chip], [data-menu-account-action]")].filter(shown).map(name),
        accountBottom: account ? round(account.getBoundingClientRect().bottom) : null, windowHeight: innerHeight
      };
    }`})(nav) : null
  };
})()`;

// Every control, text under 17px, heading and bar of the topmost dialog, else of the page (without the sidebar), one short line
// each: colours as they are drawn, their contrast with what is behind them, lines of text, and the free px left and right of a control's words.
const DETAILS = `(() => {
  const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const known = new Map();
  const paint = (colour) => {
    if (!known.has(colour)) { pen.clearRect(0, 0, 1, 1); pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); known.set(colour, [...pen.getImageData(0, 0, 1, 1).data]); }
    return known.get(colour);
  };
  const hex = ([r, g, b, a]) => a === 0 ? "none" : "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("") + (a < 255 ? "/" + Math.round(a / 2.55) + "%" : "");
  const behind = (el) => { for (let node = el; node; node = node.parentElement) { const c = paint(getComputedStyle(node).backgroundColor); if (c[3] === 255) return c; } return [255, 255, 255, 255]; };
  const light = (c) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return ((x + 0.05) / (y + 0.05)).toFixed(2); };
  const words = (el) => el.textContent.replace(/\\s+/g, " ").trim().slice(0, 110);
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" && !el.closest(".sr-only, [inert], [data-side-nav]");
  const box = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(" "); };
  const rects = (el) => { const all = []; const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = walk.nextNode(); n; n = walk.nextNode()) { if (!n.textContent.trim() || n.parentElement.closest(".sr-only")) continue; const range = document.createRange(); range.selectNodeContents(n); all.push(...[...range.getClientRects()].filter((r) => r.width > 0)); } return all; };
  const lines = (el) => new Set(rects(el).map((r) => Math.round(r.top / 6))).size;
  const type = (el) => { const s = getComputedStyle(el); return parseFloat(s.fontSize) + "px " + s.fontWeight; };
  const edge = (el) => { const s = getComputedStyle(el); const c = paint(s.borderTopColor); const width = parseFloat(s.borderTopWidth); return width ? width + "px " + hex(c) + (c[3] ? " " + contrast(c, behind(el.parentElement ?? el)) + ":1" : "") : "0"; };
  const scope = [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].filter(shown).at(-1) ?? document.body;
  const all = [...scope.querySelectorAll("*")].filter(shown);
  const cut = (el) => [el, ...el.querySelectorAll("*")].some((one) => !one.matches("svg, svg *, input") && one.scrollWidth > one.clientWidth + 1 && one.clientWidth > 0 && getComputedStyle(one).overflowX !== "visible") ? " CUT" : "";
  const controls = all.filter((el) => el.matches("button, a[href], [role=radio], input, select, textarea")).map((el) => {
    const r = el.getBoundingClientRect();
    const ink = [...rects(el), ...[...el.querySelectorAll("svg")].map((s) => s.getBoundingClientRect())];
    const free = ink.length ? Math.round(Math.min(...ink.map((i) => i.left)) - r.left) + "/" + Math.round(r.right - Math.max(...ink.map((i) => i.right))) : "-";
    const state = [el.disabled && "off", el.getAttribute("aria-pressed") === "true" && "pressed", el.getAttribute("aria-checked") === "true" && "checked", el.getAttribute("aria-current") && "current", r.height < 47.5 && "LOW " + Math.round(r.height), r.width < 47.5 && "NARROW " + Math.round(r.width)].filter(Boolean).join(",");
    return ["C", (el.getAttribute("aria-label") || words(el) || el.getAttribute("placeholder") || el.type || "").slice(0, 60), "text: " + words(el).slice(0, 40), "look " + (el.getAttribute("data-look") ?? "-"), "box " + box(el), type(el), "lines " + lines(el), "free " + free, "fill " + hex(paint(getComputedStyle(el).backgroundColor)), "edge " + edge(el), "ink " + hex(paint(getComputedStyle(el).color)), state].join(" | ") + cut(el);
  });
  const isText = (el) => !el.matches("input, textarea, select, svg *") && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
  const texts = all.filter((el) => isText(el) && parseFloat(getComputedStyle(el).fontSize) < 17).map((el) => {
    const ink = paint(getComputedStyle(el).color), under = behind(el);
    return ["T", type(el), hex(ink) + " on " + hex(under) + " " + contrast(ink, under) + ":1", "lines " + lines(el), words(el)].join(" | ");
  });
  const headings = all.filter((el) => el.matches("h1, h2, h3, [data-card-title], [data-section-heading]")).map((el) => ["H", el.tagName.toLowerCase(), type(el), "lines " + lines(el), "box " + box(el), words(el)].join(" | ") + cut(el));
  const tags = all.filter((el) => el.matches("[data-status-tag]")).map((el) => ["G", type(el), "box " + box(el), "fill " + hex(paint(getComputedStyle(el).backgroundColor)), "edge " + edge(el), words(el)].join(" | "));
  const bars = all.filter((el) => el.matches("[data-pinned-bar], [data-tab-bar], [data-tab-float-space], [data-bottom-row], [data-sale-strip], [data-action-bar], [data-header-bar], [data-sheet-header]")).map((el) => ["B", [...el.attributes].map((a) => a.name).filter((name) => name.startsWith("data-")).join(","), "box " + box(el), "fill " + hex(paint(getComputedStyle(el).backgroundColor)) + " over " + hex(behind(el.parentElement)), "edge " + edge(el)].join(" | "));
  return [...bars, ...headings, ...tags, ...controls, ...texts];
})()`;

// ---------- The camera ----------

function writeLine(line) {
  const key = ({ screen, name, shop, width, height }) => [screen, name, shop, width, height].join("|");
  const kept = existsSync(LINES) ? readFileSync(LINES, "utf8").split("\n").filter(Boolean).filter((text) => key(JSON.parse(text)) !== key(line)) : [];
  writeFileSync(LINES, `${[...kept, JSON.stringify(line)].join("\n")}\n`);
}

// The same lines short enough to read: summary.md beside the pictures.
function writeSummary() {
  if (!existsSync(LINES)) return;
  const lines = readFileSync(LINES, "utf8").split("\n").filter(Boolean).map((text) => JSON.parse(text));
  const order = (line) => [line.screen === "SB" ? 1 : 0, line.screen, line.name, line.shop, String(line.width).padStart(5, "0"), String(line.height).padStart(5, "0")].join("|");
  lines.sort((a, b) => (order(a) < order(b) ? -1 : 1));
  const joined = (list) => (list?.length ? list.join("; ") : "");
  const screens = lines.filter((line) => line.reached && line.screen !== "SB").map((line) => [
    `${line.screen} ${line.name} ${line.shop} ${line.width}`, line.dialogTitle === null ? line.title : `(${line.dialogTitle}) over ${line.title}`, line.type, `${line.contentWidth}px ${line.contentShare}%`, `${line.usedAreaFirstScreen}%`,
    line.back ? `Back ${line.backWhere}` : "-", line.mainAction ? `${line.mainAction.label}, ${line.mainAction.width}px, ${line.mainAction.where}, gap ${line.mainAction.emptyAbove}, of ${line.mainActions}` : "-",
    [line.overflow.page > 0 && `page +${line.overflow.page}`, line.overflow.area > 0 && `area +${line.overflow.area}`, line.overflow.outside.length && `outside: ${joined(line.overflow.outside)}`].filter(Boolean).join(" "),
    joined(line.cut), joined(line.twoLineButtons), line.widestButton ? `${line.widestButton.width} ${line.widestButton.label}` : "", line.pageScrolls
  ]);
  const sides = lines.filter((line) => line.reached && line.screen === "SB").map((line) => [
    `${line.name} ${line.width}x${line.height}`, line.chip ?? "", line.sidebar ? `${line.sidebar.mode} ${line.sidebar.left}+${line.sidebar.width}` : "none", line.sidebar ? `bar ${line.sidebar.scrollbar}, sideways ${line.sidebar.sideways}, moves ${line.sidebar.canGoSideways}` : "",
    line.sidebar ? `scrolls down ${line.sidebar.scrollsDownBy}, status hidden by ${line.sidebar.statusHiddenBy}` : "", joined(line.sidebar?.belowTheFold), joined(line.sidebar?.cutThrough), joined(line.sidebar?.outside), joined(line.sidebar?.cutWords), line.overflow?.page ?? ""
  ]);
  const missing = lines.filter((line) => !line.reached).map((line) => [`${line.screen} ${line.name} ${line.shop} ${line.width}`, line.why.slice(0, 240)]);
  const table = (head, rows) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((row) => `| ${row.map((value) => String(value).replaceAll("|", "/")).join(" | ")} |`)].join("\n");
  writeFileSync(join(OUT, "summary.md"), [
    table(["picture", "title", "type", "content", "used", "back", "main action", "overflow", "cut", "two-line buttons", "widest button", "scrolls"], screens), "",
    table(["sidebar", "badge", "mode, left+width", "sideways", "down", "below the fold", "cut through", "outside", "cut words", "page overflow"], sides), "",
    table(["not reached", "why"], missing), ""
  ].join("\n"));
}

const setWindow = (app, width, height) => app.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
const still = async (app) => {
  await sleep(350);
  await app.evaluate("document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))");
};

// The whole page: the window grows by what the page, the sidebar or the dialog scrolls, for the picture only (every measure is taken before).
async function photograph(app, file, width, height, { full = true } = {}) {
  const extra = full ? await app.evaluate(`Math.max(0, ...[...document.querySelectorAll("[data-page-area], [data-side-scroll], [role=dialog], [role=dialog] *")].filter((el) => el.clientHeight > 0 && /auto|scroll/.test(getComputedStyle(el).overflowY)).map((el) => el.scrollHeight - el.clientHeight))`) : 0;
  if (extra > 0) {
    await setWindow(app, width, Math.min(TALLEST, height + extra));
    await still(app);
  }
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(OUT, file), Buffer.from(data, "base64"));
  if (extra > 0) await setWindow(app, width, height);
}

// Taps and what they were: the words of the path go in the line of the picture.
function hand(app, phone) {
  const path = [];
  const on = {
    phone, app, path,
    // The first visible control with these words, as app.click, with a short wait (a screen that is not there must not cost 20 seconds).
    async tap(source) {
      await waitFor(() => app.evaluate(`(() => {
        const re = new RegExp(${JSON.stringify(source)});
        const scope = [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].filter((el) => el.offsetParent || el.getClientRects().length).at(-1) ?? document;
        const el = [...scope.querySelectorAll("button, a[href]")].find((b) => (re.test(b.textContent.replace(/\\s+/g, " ").trim()) || re.test((b.getAttribute("aria-label") || "").trim())) && b.getClientRects().length && !b.disabled && !b.closest("[inert]"));
        if (!el) { const more = document.querySelector("[data-sell-tiles-toggle]"); if (more?.textContent.trim() === "Show more") more.click(); return false; }
        el.click();
        return true;
      })()`), `a control ${source}`, STEP_MS);
      path.push(source.replace(/[\^$\\]/g, ""));
      await sleep(180);
    },
    async css(selector, what = selector) {
      await waitFor(() => app.evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.getClientRects().length && !node.disabled); if (!el) return false; el.click(); return true; })()`), selector, STEP_MS);
      path.push(what);
      await sleep(180);
    },
    async tab(name) {
      await app.tab(name);
      path.push(`${phone ? "bar" : "sidebar"}: ${name}`);
      await sleep(250);
    },
    async type(text, selector = "main input") {
      await waitFor(() => app.evaluate(`(() => { const field = [...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.getClientRects().length && !el.disabled && !el.readOnly); if (!field) return false; field.focus(); field.select?.(); return true; })()`), `a field ${selector}`, STEP_MS);
      await app.type(text);
      path.push(`(type ${/pin/i.test(selector) ? "a PIN" : text})`);
      await sleep(120);
    },
    see: (expression, what = expression) => waitFor(() => app.evaluate(`Boolean(${expression})`), what, STEP_MS),
    has: (expression) => app.evaluate(`Boolean(${expression})`),
    async steps(list) {
      for (const step of list) await on.tap(step);
    },
    async keypad(digits) {
      await app.sellByAmount();
      path.push("Sell", "Amount");
      for (const digit of digits) await on.tap(`^${digit}$`);
    },
    async settings() {
      if (phone) {
        await app.openMenu();
        path.push("account button");
      }
      await on.tap("^Settings");
      await sleep(250);
    },
    async more(row) {
      await on.tab("Money");
      await on.css("[data-more-details-row]", "More details");
      if (row) await on.css(`[data-details-group="${row}"]`, row);
      await sleep(400);
    }
  };
  return on;
}

// A window of this width with the shop in it, at the app's start. The seed runs only when the shop on the phone is another one
// or was changed; after that the page is loaded again on the same data (keepPage: what the seed holds in memory only is on the page).
async function begin(app, state, screen, shop, width) {
  const height = HEIGHTS[width];
  if (state.shop !== shop || state.changed || screen.keepPage) {
    await app.open(shop, width, height);
    state.shop = shop;
    state.changed = false;
  }
  await setWindow(app, width, height);
  if (!screen.keepPage) {
    if (screen.route) await app.evaluate(`sessionStorage.setItem("inventoryRoute", ${JSON.stringify(JSON.stringify(screen.route))}), true`);
    await app.reload();
  }
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-who-is-selling]") || !!document.querySelector("main, [data-access-lost]") && !document.querySelector("main[role=status], main > p[role=status]")`), "the app's start", 20_000);
  await sleep(300);
}

const saidOnPage = (app) => app.evaluate(`document.body.innerText.replace(/\\s+/g, " ").slice(0, 260)`).catch(() => "");

async function take(app, state, screen, shop) {
  const short = shop.startsWith("empty") ? "empty" : "data";
  const label = `${screen.n} ${screen.name} ${short}`;
  if (ONLY && !ONLY.test(label)) return;
  const file = (width) => `${screen.n}-${screen.name}-${short}-${width}.png`;
  const base = { screen: screen.n, name: screen.name, shop: short, seed: shop };
  for (const widths of [WIDE, PHONE].filter((list) => list.length)) {
    const phone = widths[0] < 768;
    if ((phone && screen.only === "wide") || (!phone && screen.only === "phone")) {
      for (const width of widths) writeLine({ ...base, width, height: HEIGHTS[width], reached: false, why: screen.onlyWhy });
      continue;
    }
    let on;
    const reach = async () => {
      on = hand(app, phone);
      await begin(app, state, screen, shop, widths[0]);
      if (screen.route) on.path.push("opened directly (no way to it in the app)");
      if (screen.saves) state.changed = true;
      await screen.go?.(on);
      if (screen.see) await on.see(screen.see, `${label}: ${screen.see}`);
      await still(app);
    };
    try {
      // A tap that came too early gets one more try, from a fresh shop.
      await reach().catch(async () => { state.changed = true; await reach(); });
    } catch (error) {
      const why = `${error.message} (after: ${on.path.join(" > ") || "the start"}); the page says: ${await saidOnPage(app)}`;
      console.log(`NOT REACHED ${label} at ${widths[0]}: ${why}`);
      for (const width of widths) writeLine({ ...base, width, height: HEIGHTS[width], reached: false, why });
      state.changed = true;
      continue;
    }
    for (const width of widths) {
      const height = HEIGHTS[width];
      try {
        await setWindow(app, width, height);
        await still(app);
        const measured = await app.evaluate(MEASURE);
        writeLine({ ...base, width, height, reached: true, picture: file(width), how: on.path.join(" > ") || "the app's start", ...measured });
        writeFileSync(join(OUT, "details", file(width).replace(/png$/, "txt")), `${(await app.evaluate(DETAILS)).join("\n")}\n`);
        await photograph(app, file(width), width, height, { full: FULL });
      } catch (error) {
        console.log(`NOT MEASURED ${label} at ${width}: ${error.message}`);
        writeLine({ ...base, width, height, reached: false, why: `not measured: ${error.message}` });
      }
    }
  }
}

async function run(screens, env = ENV) {
  mkdirSync(join(OUT, "details"), { recursive: true });
  await withEdgeApp({ seeds: SEEDS, env, startUp: true, eachLoad: EACH_LOAD }, async (app) => {
    const state = { shop: null, changed: false };
    const shops = [...new Set(screens.flatMap((screen) => screen.shops))];
    // Shop by shop, the screens that save last, so a shop is seeded as few times as can be.
    for (const shop of shops) {
      const here = screens.filter((screen) => screen.shops.includes(shop));
      for (const screen of [...here.filter((one) => !one.saves), ...here.filter((one) => one.saves)]) await take(app, state, screen, shop);
    }
  });
  writeSummary();
}

// ---------- The screens ----------

const BOTH = ["empty", "data"];
const DATA = ["data"];
const EMPTY = ["empty"];
const LONG_NAMES = ["datalong"];
const title = (words) => `[...document.querySelectorAll("main h1")].some((h) => h.getClientRects().length && ${words}.test(h.textContent.trim()))`;
const open = (words) => `[...document.querySelectorAll("[role=dialog], [role=alertdialog]")].some((d) => d.getClientRects().length && ${words}.test(d.textContent))`;

// The person of a credit: one who already owes, or in the empty shop a new one.
async function person(on) {
  await on.see(title("/Who owes you|New person/"));
  await sleep(400);
  if (await on.has(`[...document.querySelectorAll("main button")].some((b) => /Ama Boateng/.test(b.textContent))`)) {
    await on.tap("Ama Boateng");
    await on.tap("^Next");
    return;
  }
  if (await on.has(title("/Who owes you/"))) await on.tap("New person");
  await on.type("Efua Sarpong");
  await on.tap("^Next");
  await sleep(700);
}
const pay = async (on, tile, digits = "5") => {
  await on.keypad(digits);
  await on.tap("^Next · ");
  if (tile) await on.tap(tile);
};
const owe = async (on, digits) => { await pay(on, "^Owe$", digits); await on.tap("^Next$"); };
const momo = async (on) => { await pay(on, "^MoMo$"); await on.tap("^Next$"); };
const debtor = async (on, action) => {
  await on.tab("Owed");
  await on.tap(on.phone ? "^Open Ama Boateng" : "Ama Boateng");
  await sleep(300);
  if (action) await on.tap(action);
};
const collect = async (on, name = "Ama Boateng") => {
  await on.tab("Owed");
  if (on.phone) await on.tap(`^Collect from ${name}`);
  else { await on.tap(name); await on.tap("^Collect"); }
};
const allShops = async (on) => {
  await on.tab("Money");
  await on.css("[data-shop-dropdown]", "the shop");
  await on.css(`[data-shop-option="all"]`, "All shops");
  await sleep(900);
};
const items = (on) => on.tab("Items");
const tile = async (on, name) => { await on.app.toSell(); on.path.push("Sell"); await on.tap(name); };
const bread = async (on) => {
  await tile(on, "^Bread");
  await sleep(300);
  if (await on.has(`[...document.querySelectorAll("button")].some((b) => /^Add 1$/.test(b.textContent.trim()) && b.getClientRects().length)`)) await on.tap("^Add 1$");
};
// Not the phone header's "Saved on this device".
const SAVE = "^Save( |$)";
const PHONE_ONLY = "only on the phone: on wide it is part of another screen";

const SELLING = [
  { n: "15", name: "sell-amount", shops: BOTH, go: (on) => on.keypad("12") },
  { n: "20", name: "sell-with-items", shops: BOTH, async go(on) {
    await on.app.toSell();
    on.path.push("Sell");
    if (on.has && !(await on.has(`document.querySelector("[data-item-tile], [data-sell-items-wide]")`))) await on.css("[role=radio][aria-label='Sell with items'], [role=radio][aria-label^='Sell with']", "Items");
  } },
  { n: "20", name: "sell-items-cart", shops: DATA, go: async (on) => { await bread(on); await on.tap("^Sugar"); await sleep(300); if (await on.has(`document.querySelector("[role=dialog]") || ${title("/^How/")}`)) await on.tap("^Add 1"); } },
  { n: "20", name: "this-sale-sheet", shops: DATA, only: "phone", onlyWhy: PHONE_ONLY, go: async (on) => { await bread(on); await on.tap("^Show this sale$"); } },
  { n: "37", name: "how-much-is", shops: DATA, go: (on) => tile(on, "^Candles") },
  { n: "38", name: "how-many", shops: DATA, go: (on) => tile(on, "^Rice 5kg") },
  { n: "55", name: "review-and-pay", shops: BOTH, go: (on) => pay(on) },
  { n: "16", name: "split-payment", shops: BOTH, go: async (on) => { await pay(on, "^Split payment$"); await on.tap("^Next$"); }, see: title("/Split payment/") },
  { n: "17", name: "who-owes-you", shops: BOTH, go: owe, see: title("/Who owes you|New person/") },
  { n: "34", name: "new-person", shops: BOTH, go: async (on) => { await owe(on); await sleep(400); if (await on.has(title("/Who owes you/"))) await on.tap("New person"); }, see: title("/New person/") },
  { n: "18", name: "when-will-they-pay", shops: BOTH, go: async (on) => { await owe(on); await person(on); }, see: title("/^When will/") },
  { n: "19", name: "a-little-at-a-time", shops: BOTH, go: async (on) => { await owe(on); await person(on); await on.tap("A little at a time"); }, see: title("/A little at a time/") },
  { n: "19", name: "a-little-first-payment-today", shops: BOTH, go: async (on) => { await owe(on); await person(on); await on.steps(["A little at a time", "^Today$"]); }, see: title("/A little at a time/") },
  { n: "61", name: "momo-how-will-they-pay", shops: BOTH, go: momo, see: title("/MoMo payment/") },
  { n: "62", name: "customer-sends", shops: BOTH, go: async (on) => { await momo(on); await on.tap("Customer sends to my number"); }, see: title("/Customer sends/") },
  { n: "60", name: "receive-momo-payments", shops: BOTH, go: async (on) => { await momo(on); await on.tap("^Phone request"); }, see: title("/Receive MoMo/") },
  { n: "56", name: "momo-payment-request", shops: DATA, saves: true, go: async (on) => { await momo(on); await on.steps(["^Phone request", "Save and verify"]); await on.app.shows("Send request"); } },
  { n: "57", name: "waiting-for-customer", shops: DATA, saves: true, go: async (on) => { await momo(on); await on.steps(["^Phone request", "Save and verify", "Send request"]); }, see: title("/Waiting for customer/") },
  { n: "58", name: "enter-the-code", shops: DATA, saves: true, go: async (on) => { await momo(on); await on.steps(["^Phone request", "Save and verify", "^Network Telecel$", "Send request"]); }, see: title("/Enter the code/") },
  { n: "59", name: "payment-not-completed", shops: DATA, route: { route: "MoMoNotCompleted", params: { amountPesewas: 500 } } },
  { n: "30", name: "sale-recorded", shops: BOTH, saves: true, go: async (on) => { await pay(on, "^Cash$"); await on.tap("^Done$"); if (on.phone) await on.tap("^Details"); }, see: `document.querySelector("[data-result-amount]")` },
  { n: "30", name: "sale-strip", shops: DATA, saves: true, only: "phone", onlyWhy: "only on the phone: wide shows Sale recorded (30)", go: async (on) => { await pay(on, "^Cash$"); await on.tap("^Done$"); }, see: `document.querySelector("[data-sale-strip]")` },
  { n: "30", name: "sale-strip-receipt-failed", shops: DATA, saves: true, only: "phone", onlyWhy: "only on the phone: wide shows Sale recorded (30)", go: async (on) => {
    await on.app.evaluate(`Object.defineProperty(navigator, "share", { configurable: true, value: () => Promise.reject(new Error("no share sheet")) }), window.open = () => { throw new Error("blocked"); }, true`);
    await pay(on, "^Cash$");
    await on.steps(["^Done$", "Send receipt"]);
  }, see: `document.querySelector("[data-sale-strip-message] [role=alert]")` },
  { n: "30", name: "sale-strip-offline", shops: DATA, saves: true, only: "phone", onlyWhy: "only on the phone: wide shows Sale recorded (30)", go: async (on) => {
    await on.app.evaluate(`Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false }), window.dispatchEvent(new Event("offline")), true`);
    await pay(on, "^Cash$");
    await on.tap("^Done$");
  }, see: `document.querySelector("[data-sale-strip]")` },
  { n: "30", name: "sale-recorded-part-owed", shops: DATA, saves: true, go: async (on) => {
    await pay(on, "^Split payment$");
    await on.steps(["^Next$", "^Edit Cash amount$"]);
    await on.type("2", "#split-draft-amount");
    await on.steps(["^Save$", "^Owe$"]);
    await person(on);
    await on.steps([SAVE, "^Done$"]);
  }, see: `document.querySelector("[data-result-amount], [data-saved-owes]")` },
  { n: "20", name: "sell-big-total", shops: LONG_NAMES, go: async (on) => { await tile(on, "^Generator"); await sleep(300); if (await on.has(`[...document.querySelectorAll("button")].some((b) => /^Add 1$/.test(b.textContent.trim()) && b.getClientRects().length)`)) await on.tap("^Add 1$"); } },
  { n: "31", name: "saved-as-credit", shops: BOTH, saves: true, go: async (on) => { await owe(on); await person(on); await on.tap(SAVE); }, see: `document.querySelector("[data-saved-owes]")` },
  { n: "72", name: "customer-signs-after-sale", shops: BOTH, saves: true, go: async (on) => { await owe(on, "95"); await person(on); await on.tap(SAVE); }, see: title("/Please sign/") },
  { n: "00", name: "large-amount-question", shops: DATA, saves: true, go: async (on) => { await on.app.evaluate(`window.__inventory.pref("largeAmountLimitPesewas", 100)`); await pay(on, "^Cash$"); await on.tap("^Done$"); }, see: `document.querySelector("#large-amount-title")` }
];

const RECORDS_AND_MONEY = [
  { n: "22", name: "home", shops: BOTH, go: (on) => on.tab("Home") },
  { n: "22", name: "home-without-setup-card", shops: BOTH, saves: true, go: async (on) => { await on.tab("Home"); await on.css("[data-setup-skip]", "Skip for now"); }, see: `!document.querySelector("[data-setup-card]")` },
  { n: "23", name: "account-sheet", shops: BOTH, only: "phone", onlyWhy: "only on the phone: on wide the sidebar holds its rows", go: async (on) => { await on.tab("Home"); await on.app.openMenu(); on.path.push("account button"); } },
  { n: "24", name: "todays-transactions", shops: BOTH, go: async (on) => { await on.tab("Home"); await on.tap("^Today’s transactions"); }, see: `document.querySelector("[data-today-date]")` },
  { n: "30", name: "sale-details-from-24", shops: DATA, only: "phone", onlyWhy: "only on the phone: the rows of the wide table are not buttons", go: async (on) => { await on.tab("Home"); await on.tap("^Today’s transactions"); await on.tap("^Sold$"); await on.css("[data-row-open]", "a sale"); } },
  { n: "32", name: "owed", shops: BOTH, go: (on) => on.tab("Owed") },
  { n: "29", name: "debtor-detail", shops: DATA, go: async (on) => { await on.tab("Owed"); await on.tap(on.phone ? "^Open Yaw Darko" : "Yaw Darko"); } },
  { n: "43", name: "debtor-detail-late", shops: DATA, go: (on) => debtor(on) },
  { n: "25", name: "collect", shops: DATA, go: collect, see: `document.querySelector("#collect-title")` },
  { n: "25", name: "collect-momo", shops: DATA, go: async (on) => { await collect(on); await on.tap("^MoMo$"); }, see: `document.querySelector("#collect-title")` },
  { n: "25", name: "collect-split", shops: DATA, go: async (on) => { await collect(on); await on.tap("^Split payment$"); }, see: `document.querySelector("#collect-title")` },
  { n: "25", name: "collect-long-name", shops: LONG_NAMES, go: (on) => collect(on, "Nana Akosua"), see: `document.querySelector("#collect-title")` },
  { n: "22", name: "home-long-names", shops: LONG_NAMES, go: (on) => on.tab("Home") },
  { n: "32", name: "owed-long-names", shops: LONG_NAMES, go: (on) => on.tab("Owed") },
  { n: "43", name: "debtor-detail-long-name", shops: LONG_NAMES, go: async (on) => { await on.tab("Owed"); await on.tap(on.phone ? "^Open Nana Akosua" : "Nana Akosua"); } },
  // The debts cannot be read (until the next load of the page): the card of a failed load, with Retry.
  { n: "32", name: "owed-failed-load", shops: DATA, go: async (on) => {
    await on.app.evaluate(`(() => { for (const read of ["getAll", "getAllRecords", "openCursor"]) { const real = IDBIndex.prototype[read]; if (real) IDBIndex.prototype[read] = function (...args) { if (this.objectStore.name === "debts") throw new Error("the debts cannot be read"); return real.apply(this, args); }; } return true; })()`);
    await on.tab("Owed");
  }, see: `[...document.querySelectorAll("main [role=alert]")].some((el) => /could not be loaded/.test(el.textContent))` },
  { n: "39", name: "items-long-names", shops: LONG_NAMES, go: items },
  { n: "26", name: "collect-pay-part", shops: DATA, go: async (on) => { await collect(on); await on.tap("^Pay part$"); }, see: title("/^Collect/") },
  { n: "27", name: "split-payment-collect", shops: DATA, go: async (on) => { await collect(on); await on.steps(["^Pay part$", "^5$", "^Split payment$", "^Next$"]); }, see: title("/Split payment/") },
  { n: "28", name: "payment-received", shops: DATA, saves: true, go: async (on) => { await collect(on); await on.tap("^Cash$").catch(() => {}); await on.tap("Received$"); }, see: title("/Payment received/") },
  { n: "54", name: "correct-balance", shops: DATA, go: (on) => debtor(on, "^Correct balance"), see: `document.querySelector("[role=dialog]")` },
  { n: "29", name: "edit-contact", shops: DATA, go: (on) => debtor(on, "^Edit contact"), see: `document.querySelector("[role=dialog]")` },
  { n: "29", name: "send-another-reminder", shops: DATA, saves: true, go: async (on) => { await debtor(on); await on.app.evaluate("window.open = () => null, true"); await on.tap("WhatsApp$|^WhatsApp reminder|^Send reminder"); await sleep(600); await on.tap("WhatsApp$|^WhatsApp reminder|^Send reminder"); }, see: open("/Send another reminder/") },
  { n: "72", name: "customer-signs", shops: DATA, go: (on) => debtor(on, "^Get signature$"), see: title("/Please sign/") },
  { n: "73", name: "show-the-record", shops: DATA, go: (on) => debtor(on, "^Show Ama.* the record$"), see: title("/Ama/") },
  { n: "17", name: "add-debt-who", shops: BOTH, go: async (on) => { await on.tab("Owed"); await on.tap("Add debt$"); }, see: title("/Who owes you|New person/") },
  { n: "53", name: "how-much-do-they-owe", shops: BOTH, go: async (on) => { await on.tab("Owed"); await on.tap("Add debt$"); await person(on); }, see: title("/How much do they owe/") },
  { n: "MDS", name: "debt-saved", shops: BOTH, saves: true, go: async (on) => { await on.tab("Owed"); await on.tap("Add debt$"); await person(on); await on.steps(["^1$", "^0$"]); await on.type("Rice"); await on.tap("^Next"); await sleep(400); if (await on.has(title("/^When will/"))) await on.tap(SAVE); }, see: `document.querySelector("[data-saved-owes]")` },
  { n: "39", name: "items", shops: BOTH, go: items },
  { n: "39", name: "items-from-the-setup-card", shops: EMPTY, go: async (on) => { await on.tab("Home"); await on.css("[data-setup-row=items]", "Set up your shop: Add items"); } },
  { n: "40", name: "edit-item", shops: DATA, go: async (on) => { await items(on); await on.tap("^Bread"); } },
  { n: "41", name: "new-item", shops: BOTH, go: async (on) => { await items(on); await on.tap("New item$"); } },
  { n: "42", name: "delete-item", shops: DATA, go: async (on) => { await items(on); await on.steps(["^Bread", "^Delete item$"]); } },
  { n: "00", name: "leave-question", shops: DATA, go: async (on) => { await items(on); await on.tap("^Bread"); await on.type("Bread 2", "main input[maxlength='80'], main form input"); if (on.phone) await on.app.evaluate("history.back(), true"); else await on.tap("^Debtors$"); on.path.push("leave"); }, see: `document.querySelector("[aria-labelledby=leave-draft-question]")` },
  { n: "36", name: "starter-list-from-items", shops: BOTH, go: async (on) => { await items(on); await on.tap("starter list$"); } },
  { n: "80", name: "stock-arrived", shops: DATA, go: async (on) => { await items(on); await on.tap("^Stock arrived$"); }, see: title("/Stock arrived/") },
  { n: "80", name: "stock-arrived-one-line", shops: DATA, go: async (on) => { await items(on); await on.steps(["^Stock arrived$", "^Sugar"]); }, see: `document.querySelector("[data-stock-line]")` },
  { n: "80", name: "stock-arrived-from-suppliers", shops: EMPTY, go: async (on) => { await on.tab("Money"); await on.steps(["See list|^You owe", "^Stock arrived$"]); }, see: title("/Stock arrived/") },
  { n: "80", name: "stock-arrived-saved-undo", shops: DATA, saves: true, go: async (on) => { await items(on); await on.steps(["^Stock arrived$", "^Sugar", "^Save"]); }, see: `document.querySelector("[data-stock-undo-strip]")` },
  { n: "40", name: "edit-item-long-name", shops: LONG_NAMES, go: async (on) => { await items(on); await on.type("Golden"); await on.tap("^Golden Tree"); } },
  { n: "33", name: "my-money-long-shop-names", shops: LONG_NAMES, go: allShops },
  { n: "81", name: "count-stock", shops: DATA, go: async (on) => { await items(on); await on.tap("^Count stock$"); }, see: title("/Count stock/") },
  { n: "40", name: "item-deliveries", shops: DATA, go: async (on) => { await items(on); await on.steps(["^Bread", "^Deliveries$"]); }, see: title("/Deliveries/") },
  { n: "40", name: "correct-this-delivery", shops: DATA, go: async (on) => { await items(on); await on.steps(["^Bread", "^Deliveries$"]); await on.css("[data-correct-delivery]", "Correct"); }, see: `document.querySelector("[role=dialog]")` },
  { n: "44", name: "money-spent", shops: BOTH, go: async (on) => { await on.tab("Home"); await on.tap("^Money spent"); }, see: title("/Money spent/") },
  { n: "45", name: "stock-on-credit", shops: BOTH, go: async (on) => { await on.tab("Home"); await on.tap("^Money spent"); await on.type("10"); await on.steps(["^Stock$", "^No$"]); }, see: title("/Stock on credit/") },
  { n: "46", name: "you-owe-suppliers", shops: BOTH, go: async (on) => { await on.tab("Money"); await on.tap("See list|^You owe"); }, see: title("/You owe suppliers/") },
  { n: "46", name: "pay-supplier", shops: DATA, go: async (on) => { await on.tab("Money"); await on.steps(["See list|^You owe", "^Pay "]); }, see: `document.querySelector("[role=dialog]")` },
  { n: "46", name: "edit-supplier", shops: DATA, go: async (on) => { await on.tab("Money"); await on.steps(["See list|^You owe", "^Edit "]); }, see: `document.querySelector("[role=dialog]")` },
  { n: "33", name: "my-money", shops: BOTH, go: (on) => on.tab("Money") },
  { n: "33", name: "my-money-this-month", shops: DATA, go: async (on) => { await on.tab("Money"); await on.tap("^This month$"); await sleep(500); } },
  { n: "33", name: "other-dates", shops: DATA, go: async (on) => { await on.tab("Money"); await on.tap("^Other dates$"); }, see: `document.querySelector("[data-other-dates-sheet]")` },
  { n: "33", name: "profit-details", shops: DATA, go: async (on) => { await on.tab("Money"); await on.tap("^This month$"); await sleep(400); await on.tap("^Profit counts "); }, see: `document.querySelector("[data-profit-details-sheet]")` },
  { n: "AN1", name: "more-details", shops: BOTH, go: (on) => on.more() },
  { n: "AN2", name: "what-sells", shops: BOTH, go: (on) => on.more("WhatSells") },
  { n: "AN2", name: "what-sells-this-month", shops: DATA, go: async (on) => { await on.more("WhatSells"); await on.tap("^This month$"); await sleep(600); } },
  { n: "AN3", name: "how-my-stock-fared", shops: BOTH, go: (on) => on.more("HowMyStockFared") },
  { n: "AN3", name: "how-my-stock-fared-this-month", shops: DATA, go: async (on) => { await on.more("HowMyStockFared"); await on.tap("^This month$"); await sleep(600); } },
  { n: "AN4", name: "customers-and-sellers", shops: BOTH, go: (on) => on.more("CustomersAndSellers") },
  { n: "AN4", name: "customers-and-sellers-this-month", shops: DATA, go: async (on) => { await on.more("CustomersAndSellers"); await on.tap("^This month$"); await sleep(600); } }
];

const setting = (...steps) => async (on) => { await on.settings(); await on.steps(steps); await sleep(300); };
const lockRow = async (on, row) => { if (on.phone) await on.app.openMenu(); await on.css(on.phone ? `[data-account-row="${row}"]` : `[data-side-lock="${row}"]`, row === "lock" ? "Lock" : "Unlock"); };
const PIN = "482913";
const signInScreen = async (on) => { await on.tap("^Sign in to sync$"); await on.see(`document.querySelector("[data-auth-column] h1")`); };
const typeSignIn = async (on, phone) => { await signInScreen(on); await on.type(phone, "[data-auth-column] input[type=tel]"); await on.type(PIN, "[data-pin-field] input"); await on.css("[data-auth-column] form button[type=submit]", "Sign in"); };

const SETTINGS_AND_ACCOUNT = [
  { n: "47", name: "settings", shops: BOTH, go: setting() },
  { n: "47", name: "settings-every-preference", shops: ["dataplan"], go: setting(), see: `document.querySelector("[data-colours-row]") && document.getElementById("settings-profit")` },
  { n: "63", name: "momo-payments", shops: BOTH, go: setting("^MoMo payments") },
  { n: "64", name: "my-plan", shops: BOTH, go: setting("^My plan") },
  { n: "65", name: "pay-for-my-plan", shops: DATA, go: setting("^My plan", "^Pay now") },
  { n: "66", name: "plan-pay-cash", shops: DATA, go: setting("^My plan", "^Pay now", "^Cash"), see: title("/Pay cash/") },
  { n: "67", name: "plan-send-to-storekeeper", shops: DATA, go: setting("^My plan", "^Pay now", "^Mobile money"), see: title("/Send to StoreKeeper/") },
  { n: "68", name: "plan-phone-request", shops: DATA, go: setting("^My plan", "^Pay now", "^Phone request"), see: title("/Phone request/") },
  { n: "70", name: "plan-waiting-to-confirm", shops: DATA, saves: true, go: setting("^My plan", "^Pay now", "^Cash", "I gave the cash"), see: title("/Waiting to confirm/") },
  { n: "69", name: "plan-paid", shops: DATA, route: { route: "PlanPaymentResult", params: { state: "paid" } } },
  { n: "71", name: "backup-and-restore", shops: BOTH, go: setting("^Backup and restore") },
  // 82 and 86 on wide are panes of Settings (rules_global.wide_v2 F).
  { n: "82", name: "staff-and-devices", shops: ["emptysigned", "data"], go: setting("^Staff and devices"), see: `document.querySelector("#settings-pane-staff") || ${title("/Staff and devices/")}` },
  { n: "82", name: "staff-signed-out", shops: EMPTY, go: setting("^Staff and devices"), see: `document.querySelector("#settings-pane-staff") || ${title("/Staff and devices/")}` },
  { n: "83", name: "salesperson", shops: DATA, go: setting("^Staff and devices", "^Kofi Boateng"), see: title("/Kofi Boateng/") },
  { n: "84", name: "add-a-salesperson", shops: ["emptysigned", "data"], go: setting("^Staff and devices", "Add a salesperson$"), see: title("/Add a salesperson/") },
  { n: "89", name: "phone", shops: DATA, go: setting("^Staff and devices", "^Shared phone|^Samsung|Kofi Boateng’s phone"), see: title("/phone|Samsung/i") },
  { n: "86", name: "add-a-shop", shops: ["emptysigned", "data"], go: setting("^Add a shop"), see: `document.querySelector("#settings-pane-add-shop") || ${title("/Add a shop/")}` },
  { n: "85", name: "your-shops", shops: ["datatwo"], go: async (on) => { if (on.phone) { await on.app.openMenu(); await on.css("button[data-account-row=shop]", "account button > the shop"); } else await on.css("[data-side-shop-block]", "sidebar: the shop"); }, see: `document.querySelector("[data-shop-switcher]")` },
  { n: "33", name: "my-money-two-shops", shops: ["datatwo"], go: (on) => on.tab("Money") },
  { n: "33", name: "my-money-all-shops", shops: ["datatwo"], go: allShops },
  { n: "75", name: "connect-my-shop", shops: BOTH.slice(0, 1).concat("dataregister"), go: setting("^Connect my shop$"), see: title("/Connect my shop/") },
  { n: "75", name: "connect-from-the-setup-card", shops: EMPTY, go: async (on) => { await on.tab("Home"); await on.css("[data-setup-row=connect]", "Set up your shop: Connect my shop"); }, see: title("/Connect my shop/") },
  { n: "60", name: "momo-from-the-setup-card", shops: EMPTY, go: async (on) => { await on.tab("Home"); await on.css("[data-setup-row=momo]", "Set up your shop: Receive MoMo"); }, see: title("/Receive MoMo/") },
  { n: "84", name: "add-a-salesperson-from-the-setup-card", shops: ["emptysigned"], go: async (on) => { await on.tab("Home"); await on.css("[data-setup-row=staff]", "Set up your shop: Add a salesperson"); }, see: title("/Add a salesperson/") },
  { n: "76", name: "your-recovery-code", shops: ["dataregister"], saves: true, go: async (on) => {
    await setting("^Connect my shop$")(on);
    await on.type("Ama Mensah", "[data-auth-column] input[autocapitalize=words]");
    await on.type("0244123456", "[data-auth-column] input[type=tel]");
    await on.type(PIN, "[data-pin-field] input");
    await on.type(PIN, "[data-pin-field] + [data-pin-field] input");
    await on.css("[data-auth-column] form button[type=submit]", "Connect my shop");
  }, see: title("/recovery code/") },
  { n: "74", name: "sign-in", shops: ["datasignedout"], go: signInScreen },
  { n: "74", name: "sign-in-after-a-refusal", shops: ["datasignedout"], saves: true, go: (on) => typeSignIn(on, "0244123456"), see: `document.querySelector("#sign-in-error")` },
  { n: "93", name: "connect-my-shop-again", shops: ["datasignedout"], saves: true, go: async (on) => { await typeSignIn(on, "0244123456"); await on.tap("^Connect my shop again$"); }, see: title("/Connect my shop again/") },
  { n: "77", name: "forgot-your-pin", shops: ["datasignedout"], go: async (on) => { await signInScreen(on); await on.tap("^Forgot"); }, see: title("/^Forgot/") },
  { n: "78", name: "choose-your-own-pin", shops: ["datatemporary"], saves: true, go: (on) => typeSignIn(on, "0244123456"), see: title("/Choose your own PIN/") },
  { n: "79", name: "not-sent", shops: ["datarefused"], go: (on) => on.tap("^Not sent"), see: `document.querySelector("[data-not-sent-card]")` },
  { n: "90", name: "records-from-before-question", shops: ["dataquestion"], keepPage: true, see: `document.querySelector("[data-local-records-question]")` },
  { n: "92", name: "you-were-removed", shops: ["emptyremoved"], see: `document.querySelector("[data-access-lost] h1")` },
  { n: "92", name: "this-phone-was-removed", shops: ["emptyrevoked"], see: `document.querySelector("[data-access-lost] h1")` },
  { n: "21", name: "how-do-you-want-to-sell", shops: ["emptyfirst"], see: title("/How do you want to sell/") },
  { n: "35", name: "what-do-you-sell", shops: ["emptyfirst"], go: (on) => on.steps(["^With items", "^Continue$"]), see: title("/What do you sell/") },
  { n: "51", name: "more-categories", shops: ["emptyfirst"], go: (on) => on.steps(["^With items", "^Continue$", "^More categories$"]), see: title("/More categories/") },
  { n: "36", name: "your-starter-list", shops: ["emptyfirst"], go: (on) => on.steps(["^With items", "^Continue$", "^Provisions shop", "^Continue"]), see: title("/starter list|Your/i") },
  { n: "52", name: "your-starter-list-grouped", shops: ["emptyfirst"], go: (on) => on.steps(["^With items", "^Continue$", "^Provisions shop", "^Food and drinks", "^Fresh produce", "^Hair and beauty", "^Continue"]), see: `document.querySelectorAll("[data-starter-rows]").length > 1 || innerWidth < 768 && ${title("/starter list|Your/i")}` },
  { n: "LK1", name: "set-your-lock-pin", shops: DATA, go: (on) => lockRow(on, "lock"), see: `document.querySelector("[role=dialog][aria-labelledby=owner-lock-title]")` },
  { n: "LK2", name: "enter-your-lock-pin", shops: DATA, saves: true, go: async (on) => {
    await lockRow(on, "lock");
    await on.type("4821", "#owner-lock-pin");
    await on.type("4821", "#owner-lock-pin-again");
    await on.tap("^Save and lock$");
    await on.see(`!document.querySelector("[role=dialog][aria-labelledby=owner-lock-title]") && document.querySelector('[data-header-lock], [data-side-lock="unlock"]')`, "locked");
    await lockRow(on, "unlock");
  }, see: `document.querySelector("[role=dialog][aria-labelledby=owner-lock-title]")` },
  { n: "00", name: "sign-out-question", shops: DATA, go: async (on) => { if (on.phone) { await on.app.openMenu(); await on.css("[data-account-row=sign-out]", "account button > Sign out"); } else await on.css("[data-menu-account-action=sign-out]", "sidebar: Sign out"); }, see: open("/Sign out/") }
];

const SELLER = ["emptyseller", "dataseller"];
const SELLER_DATA = ["dataseller"];
// 87 is asked at the start, or else when a sale goes to its payment.
async function whoIsSelling(on) {
  await sleep(1_500);
  if (!(await on.has(`document.querySelector("[data-who-is-selling]")`))) { await on.keypad("5"); await on.tap("^Next · "); }
  await on.see(`document.querySelector("[data-who-is-selling]")`);
}
const SALESPERSON = [
  { n: "20", name: "seller-sell", shops: SELLER, go: async (on) => { await on.app.toSell(); on.path.push("Sell"); } },
  { n: "22", name: "seller-home", shops: SELLER, go: (on) => on.tab("Home") },
  { n: "23", name: "seller-account-sheet", shops: SELLER_DATA, only: "phone", onlyWhy: "only on the phone: on wide the sidebar holds its rows", go: async (on) => { await on.app.openMenu(); on.path.push("account button"); } },
  { n: "24", name: "seller-todays-transactions", shops: SELLER, go: (on) => (on.phone ? on.tab("Today") : on.tap("^Today’s transactions")) },
  { n: "32", name: "seller-owed", shops: SELLER, go: (on) => on.tab("Owed") },
  { n: "43", name: "seller-debtor-detail", shops: SELLER_DATA, go: (on) => debtor(on) },
  { n: "39", name: "seller-items", shops: SELLER, go: items },
  { n: "80", name: "seller-stock-arrived", shops: SELLER_DATA, go: async (on) => { await items(on); await on.tap("^Stock arrived$"); }, see: title("/Stock arrived/") },
  { n: "47", name: "seller-settings", shops: SELLER, go: setting() },
  { n: "91", name: "records-from-before-note", shops: ["dataparked"], go: async (on) => { await on.app.toSell(); on.path.push("Sell"); } },
  { n: "87", name: "who-is-selling", shops: ["datashared"], go: whoIsSelling, see: `document.querySelector("[data-who-is-selling]")` },
  { n: "87", name: "who-is-selling-at-the-start", shops: ["datashared"], keepPage: true, see: `document.querySelector("[data-who-is-selling]")` },
  { n: "88", name: "seller-pin-use", shops: ["datashared"], go: async (on) => { await whoIsSelling(on); await on.tap("^Kofi Boateng$"); }, see: `document.querySelector("[data-seller-pin-use]")` },
  { n: "88", name: "seller-pin-change", shops: ["datashared"], go: async (on) => { await whoIsSelling(on); await on.tap("^Kofi Boateng$"); await on.type("4821", "[data-seller-pin-use] [data-pin-field] input"); }, see: `document.querySelector("[data-seller-pin-change]")` }
];

const LIMIT = 3_600_000;
test("wide inventory, part 1: selling, credit and MoMo", { skip, timeout: LIMIT }, () => run(SELLING));
const half = (list, name) => { const at = list.findIndex((screen) => screen.name === name); return [list.slice(0, at), list.slice(at)]; };
const [TO_ITEMS, FROM_STOCK] = half(RECORDS_AND_MONEY, "edit-item");
const [TO_CONNECT, FROM_CONNECT] = half(SETTINGS_AND_ACCOUNT, "connect-my-shop");
test("wide inventory, part 2a: Home, Owed, debts and Items", { skip, timeout: LIMIT }, () => run(TO_ITEMS));
test("wide inventory, part 2b: one item, stock, suppliers, My money and the analysis screens", { skip, timeout: LIMIT }, () => run(FROM_STOCK));
test("wide inventory, part 3a: Settings, plan, staff and shops", { skip, timeout: LIMIT }, () => run(TO_CONNECT));
test("wide inventory, part 3b: connect, sign-in, first run and the lock", { skip, timeout: LIMIT }, () => run(FROM_CONNECT));
test("wide inventory, part 4: the salesperson's screens and the shared phone", { skip, timeout: LIMIT }, () => run(SALESPERSON));

// ---------- Part 6, the sweep: what a still picture cannot show. Every answer is a line of points.txt ----------

const point = (line) => { mkdirSync(OUT, { recursive: true }); appendFileSync(join(OUT, "points.txt"), `${line}\n`); console.log(line); };
const shoot = async (app, name) => { const { data } = await app.send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, "base64")); };
const inApp = (work) => withEdgeApp({ seeds: SEEDS, env: ENV, startUp: true, eachLoad: EACH_LOAD }, work);
// The first of these screens in a fresh start of the app, at one window size.
async function at(app, state, shop, width, go) {
  await begin(app, state, {}, shop, width);
  const on = hand(app, width < 768);
  await go(on);
  await still(app);
  return on;
}

// Two screens as other builds draw them: receipts off, and Home with the latest transactions.
const OTHER_BUILDS = [
  { n: "22", name: "home-latest-transactions", shops: DATA, only: "phone", onlyWhy: "a choice for the phone's Home only", go: (on) => on.tab("Home") },
  { n: "30", name: "sale-strip-receipts-off", shops: DATA, saves: true, only: "phone", onlyWhy: "only on the phone: wide shows Sale recorded (30)", go: async (on) => { await pay(on, "^Cash$"); await on.tap("^Done$"); }, see: `document.querySelector("[data-sale-strip]")` }
];
test("sweep, part 6a: receipts off, and Home with the latest transactions", { skip, timeout: LIMIT }, () => run(OTHER_BUILDS, { ...ENV, VITE_ENABLE_POS_RECEIPTS: "false", VITE_HOME_TRANSACTIONS: "latest" }));

// Point 24. The heading's own width on one line, the room beside it with Excel and CSV at 48px and 15px words (padding 12, 10 and 8px
// a side, 8px between them, 12px before them), and two trials drawn on the page: beside the heading, and on the line under it.
const EXPORT_FIT = (heading) => `(() => {
  const head = document.querySelector(${JSON.stringify(heading)});
  const width = (text, like, more = "") => { const s = document.createElement("span"); const c = getComputedStyle(like); s.textContent = text; s.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;font-family:" + c.fontFamily + ";font-size:" + c.fontSize + ";font-weight:" + c.fontWeight + ";letter-spacing:" + c.letterSpacing + ";" + more; document.body.append(s); const w = s.getBoundingClientRect().width; s.remove(); return w; };
  const words = head.textContent.trim();
  const bar = head.closest("[data-header-bar]");
  const row = (bar ?? head).getBoundingClientRect();
  const back = bar?.querySelector("button[aria-label=Back]") ? 60 : 0;
  const right = bar?.querySelector("[data-header-right]");
  const eye = right ? right.getBoundingClientRect().width + 12 : 0;
  const buttonLike = document.querySelector("main button[data-look]") ?? head;
  const small = (text) => width(text, buttonLike, "font-size:15px;font-weight:600;");
  const padding = bar ? 0 : 8;
  const out = { heading: words, size: getComputedStyle(head).fontSize, needs: Math.round(width(words, head)), longestWord: Math.round(Math.max(...words.split(" ").map((word) => width(word, head)))), row: Math.round(row.width), back, eye, excel: Math.round(small("Excel")), csv: Math.round(small("CSV")), one: Math.round(small("Export")) };
  out.room = Object.fromEntries([12, 10, 8].map((pad) => { const each = (text) => Math.max(48, small(text) + 2 * pad + 2); const both = each("Excel") + 8 + each("CSV"); return [pad, { both: Math.round(both), left: Math.round(row.width - padding - back - eye - 12 - both), leftWithOneButton: Math.round(row.width - padding - back - eye - 12 - each("Export")) }]; }));
  return out;
})()`;
const EXPORT_TRIAL = (heading, place) => `(() => {
  const head = document.querySelector(${JSON.stringify(heading)});
  const group = document.querySelector("[data-export-buttons]");
  const buttons = [...group.querySelectorAll("button")];
  const holder = document.createElement("div");
  holder.style.cssText = "display:flex;gap:8px;flex:none;margin-left:12px";
  for (const button of buttons) {
    for (const [name, value] of [["min-height", "48px"], ["height", "48px"], ["width", "auto"], ["font-size", "15px"], ["padding", "0 12px"], ["min-width", "48px"]]) button.style.setProperty(name, value, "important");
    holder.append(button);
  }
  group.style.display = "none";
  const bar = head.closest("[data-header-bar]");
  if (${JSON.stringify(place)} === "under") { holder.style.justifyContent = "flex-end"; holder.style.marginLeft = "0"; (bar ?? head).after(holder); }
  else if (bar) { bar.querySelector("[data-header-spacer=right]")?.remove(); head.after(holder); }
  else { const row = document.createElement("div"); row.style.cssText = "display:flex;align-items:center;min-width:0"; head.replaceWith(row); head.style.flex = "1"; head.style.minWidth = "0"; row.append(head, holder); }
  document.querySelector("[data-page-area]")?.scrollTo(0, 0);
  holder.scrollIntoView({ block: "center" });
  const range = document.createRange(); range.selectNodeContents(head);
  const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top / 6)));
  return { lines: tops.size, headingHeight: Math.round(head.getBoundingClientRect().height), buttons: buttons.map((b) => b.textContent + " " + Math.round(b.getBoundingClientRect().width) + "x" + Math.round(b.getBoundingClientRect().height)), sideways: document.documentElement.scrollWidth - innerWidth, outside: Math.max(0, Math.round(holder.getBoundingClientRect().right - (innerWidth - 16))) };
})()`;
const EXPORTS = [
  { key: "what-sells", shop: "data", heading: "main h1", go: (on) => on.more("WhatSells") },
  { key: "stock-title", shop: "data", heading: "main h1", go: (on) => on.more("HowMyStockFared") },
  { key: "stock-section", shop: "data", heading: "#stock-fared-heading", go: (on) => on.more("HowMyStockFared") },
  { key: "customers-and-sellers", shop: "data", heading: "main h1", go: (on) => on.more("CustomersAndSellers") },
  { key: "my-money-one-shop", shop: "data", heading: "main h1", none: true, go: (on) => on.tab("Money") },
  { key: "my-money-all-shops", shop: "datatwo", heading: "main h1", go: allShops }
];
test("sweep, part 6b: Excel and CSV beside their heading at 340 and 360", { skip, timeout: LIMIT }, () => inApp(async (app) => {
  const state = { shop: null, changed: false };
  for (const { key, shop, heading, none, go } of EXPORTS) for (const width of [340, 360]) {
    await at(app, state, shop, width, go);
    await waitFor(() => app.evaluate(`!!document.querySelector(${JSON.stringify(none ? heading : "[data-export-buttons]")})`), `${key}: the buttons`, STEP_MS);
    const drawn = await app.evaluate(`!!document.querySelector("[data-export-buttons]")`);
    point(`24 | ${key} ${width} | buttons there now: ${drawn} | ${JSON.stringify(await app.evaluate(EXPORT_FIT(heading)))}`);
    if (!drawn) continue;
    for (const place of ["beside", "under"]) {
      if (place === "under") await at(app, state, shop, width, go);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-export-buttons] button")`), `${key}: the buttons`, STEP_MS);
      point(`24 | ${key} ${width} | trial ${place} | ${JSON.stringify(await app.evaluate(EXPORT_TRIAL(heading, place)))}`);
      await still(app);
      await shoot(app, `P24-trial-${key}-${place}-${width}`);
    }
  }
}));

// Point 25. Settings from the tap on: every state the Preferences card is drawn in, frame by frame.
const PREFERENCES = `(() => {
  window.__rows = [];
  let tapped = performance.now();
  document.addEventListener("click", () => { tapped = performance.now(); }, true);
  const look = () => {
    const card = document.querySelector("[data-preferences-rows]") ?? document.querySelector("section[aria-labelledby=settings-preferences] > div");
    if (card) {
      const under = document.querySelector("section[aria-labelledby=settings-payments]") ?? card;
      const r = under.getBoundingClientRect();
      const now = { rows: card.children.length, has: ["settings-profit", "settings-require-items"].filter((id) => document.getElementById(id)).join("+") || "neither", colours: !!card.querySelector("[data-colours-row]"), card: Math.round(card.getBoundingClientRect().height), under: Math.round(under === card ? r.bottom : r.top) };
      const last = window.__rows.at(-1);
      if (last && JSON.stringify(last.now) === JSON.stringify(now)) last.frames += 1;
      else window.__rows.push({ ms: Math.round(performance.now() - tapped), frames: 1, now });
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  return true;
})()`;
test("sweep, part 6c: the Preferences rows that come late", { skip, timeout: LIMIT }, () => inApp(async (app) => {
  const state = { shop: null, changed: false };
  for (const shop of ["data", "dataplan"]) for (const width of [340, 1280]) for (const slower of [1, 4]) for (const time of [1, 2, 3]) {
    await begin(app, state, {}, shop, width);
    const on = hand(app, width < 768);
    await app.send("Emulation.setCPUThrottlingRate", { rate: slower });
    await app.evaluate(PREFERENCES);
    if (width < 768) { await app.openMenu(); await on.tap("^Settings"); } else await on.tap("^Settings");
    await sleep(1_500);
    const states = await app.evaluate("window.__rows");
    await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    const first = states[0], last = states.at(-1);
    point(`25 | ${shop} ${width} | processor ${slower}x slower | opening ${time} | the rows under move ${last.now.under - first.now.under}px, ${last.ms - first.ms} ms after the first drawing | ${states.map(({ ms, frames, now }) => `${ms} ms ${frames}f ${now.has}${now.colours ? "+colours" : ""} card ${now.card} under ${now.under}`).join(" > ")}`);
  }
}));

// Point 26, on the real production build: from the first frame that shows a colour of the palette to the first one in the shop's (Teal).
const COLOURS = `(() => {
  window.__colours = [];
  const SHOWN = "[class*=bg-primary], [class*=text-primary], [class*=border-primary], [class*=bg-light], [class*=text-accent], [class*=border-accent], [class*=text-on-light]";
  const look = () => {
    const root = document.documentElement;
    if (root && document.body) {
      const now = { palette: root.style.getPropertyValue("--color-primary-ink").trim() ? "shop" : "build", coloured: [...document.querySelectorAll(SHOWN)].filter((el) => el.getClientRects().length).length, screen: document.querySelector("[data-tab-bar]") ? "app" : document.querySelector("main") ? "loading" : "empty" };
      const last = window.__colours.at(-1);
      if (last && JSON.stringify(last.now) === JSON.stringify(now)) last.frames += 1;
      else window.__colours.push({ ms: Math.round(performance.now()), frames: 1, now });
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
})()`;
test("sweep, part 6d: the colours at the start of the built app", { skip, timeout: LIMIT }, async () => {
  const { buildApp, createSite, WORKER_READY } = await import("./helpers/builtApp.js");
  const site = createSite(await buildApp());
  await withEdgeApp({ seeds: SEEDS, site }, async (app) => {
    await app.open("datateal", 340, 667);
    await app.send("Page.addScriptToEvaluateOnNewDocument", { source: COLOURS });
    const measure = async (how, slower, time) => {
      const drawn = await waitFor(async () => { const all = await app.evaluate("window.__colours ?? []").catch(() => []); return all.at(-1)?.now.palette === "shop" && all.at(-1).now.screen === "app" && all; }, `${how}: the shop's colours`, 30_000);
      const wrong = drawn.filter(({ now }) => now.coloured > 0 && now.palette === "build");
      const right = drawn.find(({ now }) => now.palette === "shop");
      point(`26 | ${how} | processor ${slower}x slower | start ${time} | build colours for ${wrong.length ? right.ms - wrong[0].ms : 0} ms, ${wrong.reduce((sum, one) => sum + one.frames, 0)} frames (${wrong.length ? `from ${wrong[0].ms} ms` : "never"}, up to ${Math.max(0, ...wrong.map(({ now }) => now.coloured))} coloured parts) | ${drawn.slice(0, 12).map(({ ms, frames, now }) => `${ms} ms ${frames}f ${now.screen} ${now.palette} ${now.coloured}`).join(" > ")}`);
    };
    for (const slower of [1, 4]) {
      for (const time of [1, 2, 3, 4, 5]) {
        await app.forgetApp();
        await app.send("Emulation.setCPUThrottlingRate", { rate: slower });
        await app.visit();
        await measure("cold start (nothing kept)", slower, time);
        await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      }
      await app.evaluate(WORKER_READY);
      for (const time of [1, 2, 3, 4, 5]) {
        await app.send("Emulation.setCPUThrottlingRate", { rate: slower });
        await app.visit();
        await measure("start with the app kept on the phone", slower, time);
        await app.evaluate("window.__colours = undefined, true");
        await app.send("Page.reload");
        await measure("reload", slower, time);
        await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      }
    }
    await still(app);
    await shoot(app, "P26-the-shops-colours-340");
    await app.evaluate(`document.documentElement.removeAttribute("style"), true`);
    await still(app);
    await shoot(app, "P26-the-builds-colours-340");
  });
});

// Points 3, 12, 18 and 23, and the owner's rail on a short window.
const MOVES = (group) => `(async () => {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const ink = (el) => { const range = document.createRange(); const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let node = walk.nextNode(); while (node && !node.textContent.trim()) node = walk.nextNode(); range.selectNodeContents(node); return range.getBoundingClientRect(); };
  const list = () => [...document.querySelectorAll(${JSON.stringify(group)})].filter((el) => el.getClientRects().length && !el.disabled);
  const said = [];
  for (let i = 0; i < Math.min(4, list().length); i += 1) {
    const el = list()[i];
    if (el.getAttribute("aria-pressed") === "true" || el.getAttribute("aria-checked") === "true") continue;
    const before = ink(el), box = el.getBoundingClientRect(), line = getComputedStyle(el).borderTopWidth;
    el.click();
    await wait(400);
    const same = list()[i];
    if (!same) { said.push("gone"); break; }
    const after = ink(same), now = same.getBoundingClientRect();
    said.push(same.textContent.trim().slice(0, 20) + ": words " + (after.left - before.left).toFixed(1) + "/" + (after.top - before.top).toFixed(1) + "px, box " + (now.width - box.width).toFixed(1) + "/" + (now.height - box.height).toFixed(1) + "px, line " + line + " to " + getComputedStyle(same).borderTopWidth);
  }
  return said.join("; ");
})()`;
const BAR = `(() => {
  const bar = document.querySelector("[data-tab-bar]").getBoundingClientRect();
  const tab = document.querySelector("[data-tab-bar] [data-tab=Home]");
  const icon = tab.querySelector("svg").getBoundingClientRect(), label = tab.querySelector("span").getBoundingClientRect();
  const circle = document.querySelector("[data-sell-circle]").getBoundingClientRect(), word = document.querySelector("[data-sell-label]").getBoundingClientRect();
  const space = document.querySelector("[data-tab-float-space]").getBoundingClientRect();
  const pinned = [...document.querySelectorAll("[data-pinned-bar]")].filter((el) => el.getClientRects().length).at(-1)?.getBoundingClientRect();
  const size = (el) => getComputedStyle(el).fontSize;
  return { barHeight: bar.height, iconUnderTheTop: icon.top - bar.top, labelAboveTheBottom: bar.bottom - label.bottom, labelSize: size(tab), circle: circle.width, circleAboveTheBar: bar.top - circle.top, airUnderTheCircle: +(word.top - circle.bottom).toFixed(1), airUnderItsWord: +(bar.bottom - word.bottom).toFixed(1), bandOverTheBar: space.height, pinnedRowTouchesTheBand: pinned ? Math.abs(pinned.bottom - space.top) < 1 : null, pageColour: getComputedStyle(document.querySelector("[data-page-area]").parentElement).backgroundColor };
})()`;
const TILES = `(() => {
  const area = document.querySelector("[data-page-area]").getBoundingClientRect();
  const bar = [...document.querySelectorAll("[data-pinned-bar]")].filter((el) => el.getClientRects().length).at(-1)?.getBoundingClientRect();
  const bottom = Math.min(area.bottom, bar?.top ?? area.bottom);
  const tiles = [...document.querySelectorAll("[data-item-tile]")].filter((el) => el.getClientRects().length).map((el) => el.getBoundingClientRect());
  const rows = [...new Map(tiles.map((r) => [Math.round(r.top), r])).values()];
  return { tiles: tiles.length, rowHeights: rows.map((r) => +r.height.toFixed(2)), rowsWhole: rows.filter((r) => r.bottom <= bottom + 0.5).length, room: Math.round(bottom - (rows[0]?.top ?? 0)), avatar: !!document.querySelector("[data-item-tile] [class*=bg-light-avatar]")?.getClientRects().length };
})()`;
test("sweep, part 6e: chips that move, the bottom bar, the Sell tiles and the short rail", { skip, timeout: LIMIT }, () => inApp(async (app) => {
  const state = { shop: null, changed: false };
  const CHIPS = [
    ["My money, periods", "[data-periods] button", (on) => on.tab("Money")],
    ["Collect, how much and how", "[role=dialog] button[aria-pressed], [role=dialog] [role=radio]", (on) => collect(on)],
    ["Review and charge, ways to pay", "[role=dialog] button[aria-pressed], [role=dialog] [role=radio], main button[aria-pressed]", (on) => pay(on)],
    ["Owed, filters", "main button[aria-pressed]", (on) => on.tab("Owed")],
    ["Money spent, what for", "main button[aria-pressed], main [role=radio]", async (on) => { await on.tab("Home"); await on.tap("^Money spent"); }]
  ];
  for (const [name, group, go] of CHIPS) {
    await at(app, state, "data", 340, go);
    point(`3 | ${name} 340 | ${await app.evaluate(MOVES(group)) || "no chip to choose"}`);
  }
  for (const width of [340, 360]) for (const [name, go] of [["Items", items], ["Sell", (on) => on.app.toSell()]]) {
    await at(app, state, "data", width, go);
    point(`12, 18 | ${name} ${width} | ${JSON.stringify(await app.evaluate(BAR))}`);
    await shoot(app, `P12-bar-${name.toLowerCase()}-${width}`);
  }
  HEIGHTS[393] = 786;
  for (const shop of ["data", "datalong"]) for (const width of [340, 360, 393]) {
    await at(app, state, shop, width, (on) => on.app.toSell());
    point(`23 | ${shop} ${width} as it opens | ${JSON.stringify(await app.evaluate(TILES))}`);
    await shoot(app, `P23-sell-${shop}-${width}`);
    await app.evaluate(`(document.querySelector("[data-sell-tiles-toggle]")?.click(), true)`);
    await still(app);
    point(`23 | ${shop} ${width} after Show more | ${JSON.stringify(await app.evaluate(TILES))}`);
    await shoot(app, `P23-sell-${shop}-more-${width}`);
  }
  for (const shop of ["chiplocked", "chipworst"]) for (const [width, height] of [[768, 700], [768, 640], [1280, 640]]) {
    await begin(app, state, {}, shop, 1280);
    await setWindow(app, width, height);
    await still(app);
    const { sidebar } = await app.evaluate(MEASURE);
    point(`rail | ${shop} ${width}x${height} | ${JSON.stringify({ mode: sidebar.mode, height: sidebar.height, rowsScrollBy: sidebar.scrollsDownBy, below: sidebar.belowTheFold, cutThrough: sidebar.cutThrough, accountBottom: sidebar.accountBottom, rows: sidebar.rows })}`);
    await shoot(app, `P-rail-${shop}-${width}x${height}`);
  }
}));

// Part 7: the pictures of a width on sheets to look through, four on each, with their names. Not one of them is a new picture.
const SHEETS = [[340, 1, 4], [360, 1, 4], [1280, 0.58, 2], [1024, 0.72, 2]];
test("sweep, part 7: the pictures on sheets", { skip, timeout: LIMIT }, async () => {
  mkdirSync(join(OUT, "sheets"), { recursive: true });
  await withEdgeApp({ seeds: { empty: SEEDS.empty }, env: ENV, startUp: true, eachLoad: EACH_LOAD }, async (app) => {
    await app.send("Page.navigate", { url: "about:blank" });
    await sleep(500);
    for (const [width, scale, across] of SHEETS) {
      const names = readdirSync(OUT).filter((name) => name.endsWith(`-${width}.png`) && !/^(P|SB)/.test(name) && (!ONLY || ONLY.test(name))).sort();
      for (let first = 0; first < names.length; first += 4) {
        const some = names.slice(first, first + 4);
        const sheet = Math.ceil(across * (width * scale + 12) + 12);
        await setWindow(app, sheet, 800);
        await app.evaluate(`(async () => {
          document.body.style.cssText = "margin:0;padding:12px;background:#777;display:grid;gap:12px;align-items:start;grid-template-columns:repeat(${across}, ${width * scale}px)";
          document.body.innerHTML = ${JSON.stringify(some.map((name) => `<figure style="margin:0"><figcaption style="font:bold 15px sans-serif;background:#ff0;overflow-wrap:anywhere">${name.replace(".png", "")}</figcaption><img style="display:block;width:100%" src="data:image/png;base64,${readFileSync(join(OUT, name)).toString("base64")}"></figure>`).join(""))};
          await Promise.all([...document.images].map((image) => image.decode()));
          return true;
        })()`);
        const tall = await app.evaluate("Math.ceil(document.documentElement.scrollHeight)");
        await setWindow(app, sheet, tall);
        await still(app);
        await shoot(app, join("sheets", `${width}-${String(first / 4 + 1).padStart(2, "0")}`));
      }
    }
  });
});

// The sidebar with every badge it can show, open and folded, in real window heights (nothing grows for these pictures); then
// its sides at many widths, for a sideways scroll or a cut edge.
const BADGES = [
  ["device", "empty"], ["saved", "emptysigned"], ["waiting", "chipwaiting"], ["syncing", "chipsyncing"], ["not-sent", "chipnotsent"], ["not-sent-two-shops", "chipworst"], ["sign-in", "chipsignin"],
  ["offline", "chipoffline"], ["server-unreachable", "chipunreachable"], ["both-warnings", "chipboth"], ["locked", "chiplocked"], ["salesperson", "emptyseller"], ["shared-phone", "datashared"]
];
const WINDOWS = [[1024, 768], [1280, 800], [1920, 1080], [1280, 620], [1280, 720], [1366, 657], [1920, 950]];
const SWEEP = [768, 800, 900, 1024, 1100, 1200, 1279, 1280, 1300, 1366, 1440, 1536, 1600, 1920, 2560];

test("wide inventory, part 5: the sidebar with every badge, and at many widths", { skip, timeout: LIMIT }, async () => {
  mkdirSync(OUT, { recursive: true });
  await withEdgeApp({ seeds: SEEDS, env: ENV, startUp: true, eachLoad: EACH_LOAD }, async (app) => {
    for (const [badge, seed] of BADGES) {
      if (ONLY && !ONLY.test(`SB sidebar-${badge}`)) continue;
      const short = seed.startsWith("data") ? "data" : "empty";
      const state = { shop: null, changed: true };
      await begin(app, state, {}, seed, 1280);
      // The chip comes after the counts are read; Syncing… after a second; the server is found unreachable after a try.
      await sleep(["syncing", "server-unreachable", "both-warnings"].includes(badge) ? 4_000 : 1_200);
      if (badge === "shared-phone") await app.evaluate(`[...document.querySelectorAll("[role=dialog] button")].find((b) => /^Close$/.test(b.getAttribute("aria-label") ?? ""))?.click(), true`);
      for (const folded of [false, true]) {
        if (folded) await app.click("^Collapse menu$").catch((error) => console.log(`the fold button: ${error.message}`));
        for (const [width, height] of WINDOWS) {
          if (folded && width < 1280) continue;
          await setWindow(app, width, height);
          await still(app);
          const measured = await app.evaluate(MEASURE);
          const name = `sidebar-${badge}${folded ? "-folded" : ""}`;
          const picture = `SB-${name}-${short}-${width}${height === HEIGHTS[width] ? "" : `x${height}`}.png`;
          writeLine({ screen: "SB", name, shop: short, seed, width, height, reached: true, picture, chip: await app.evaluate(`document.querySelector("[data-side-nav] [data-sync-chip]")?.getAttribute("aria-label") ?? document.querySelector("[data-side-nav] [data-syncing]")?.textContent ?? null`), ...measured });
          await photograph(app, picture, width, height, { full: false });
        }
        await setWindow(app, 1280, HEIGHTS[1280]);
      }
      if (badge !== "sign-in") continue;
      await app.evaluate(`localStorage.clear(), true`);
      await app.reload();
      await sleep(800);
      for (const width of SWEEP) {
        for (const height of [500, 900]) {
          await setWindow(app, width, height);
          await still(app);
          const { sidebar, overflow } = await app.evaluate(MEASURE);
          writeLine({ screen: "SB", name: "sweep", shop: short, seed, width, height, reached: true, picture: null, sidebar, overflow });
        }
      }
    }
  });
  writeSummary();
});
