// Sync end-to-end, the hard cases: the real local backend against the situations most likely to
// break sync. Not part of the test suite (docs: scripts/sync-e2e.mjs is the plain run).
//
//   1. Start the backend on http://localhost:8080 (its own repo; a fresh database is best).
//   2. node scripts/sync-e2e-chaos.mjs      (or: node scripts/sync-e2e-chaos.mjs http://host:port)
//
// One shop, registered through src/sync/auth.js on device A (the owner's phone). Other devices sign
// in by raw HTTP with their own device id: C (a second owner device), and per scenario a phone with a
// wrong clock, a salesperson's till and a device that joins the shop. Each scenario prints PASS or
// FAIL per check; a scenario that throws is one FAIL and the next one still runs. Exit code 0 only
// when every check passed.
import "fake-indexeddb/auto";
import { appDb, getDevice } from "../src/db/appDb.js";
import { putThing } from "../src/db/envelope.js";
import { createProduct, updateProduct } from "../src/db/products.js";
import { createId } from "../src/lib/ids.js";
import { toInternationalPhone } from "../src/lib/phoneNumber.js";
import { addStaff, registerShop, setApiUrl, syncTransport } from "../src/sync/auth.js";
import { BASE, COUNTRY, check, finish, makeDevice, on, phone, rawTransport, serverUp, signIn, sync } from "./sync-e2e-lib.mjs";

const OWNER_PIN = "482916";
const STAFF_TEMP_PIN = "735102";
const STAFF_PIN = "619274";

// Field clocks are Date.now(): a short wait makes "later" really later.
const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
const text = (value) => JSON.stringify(value);

// Every device pushes and pulls, twice, so each one has what the others pushed.
async function settle(ctx, devices) {
  for (let round = 0; round < 2; round += 1) {
    for (const device of devices) await sync(device, ctx.shopId, device.transport, { quiet: true });
  }
}

// Another owner device: its own database, device id and session.
async function ownerDevice(ctx, label) {
  const device = await makeDevice(label, ctx.shopId);
  const session = await signIn({ phone: ctx.ownerAuthPhone, pin: OWNER_PIN, deviceId: device.deviceId, deviceName: `E2E ${label}` });
  device.session = session;
  device.transport = rawTransport(session);
  return device;
}

async function setup() {
  await setApiUrl(BASE);
  const shopId = createId();
  const ownerPhone = phone();
  const staffPhone = phone();
  const { deviceId } = await getDevice();
  const a = await makeDevice("A-owner", shopId, deviceId);
  await putThing(a.database.shop, { id: shopId, shopId, name: "E2E Chaos Provisions", country: COUNTRY, currency: "GHS", currencyExponent: 2, createdAt: Date.now(), v: 1, deletedAt: null });
  await registerShop({ name: "Ama Owner", shopId, shopName: "E2E Chaos Provisions", phone: ownerPhone, pin: OWNER_PIN, country: COUNTRY, deviceName: "E2E owner phone" });
  await addStaff(shopId, { name: "Kofi Sales", phone: staffPhone, tempPin: STAFF_TEMP_PIN, country: COUNTRY });
  a.transport = syncTransport;
  const ctx = {
    shopId,
    a,
    ownerAuthPhone: toInternationalPhone(ownerPhone, COUNTRY),
    staffAuthPhone: toInternationalPhone(staffPhone, COUNTRY),
    devices: [a]
  };
  ctx.c = await ownerDevice(ctx, "C-tablet");
  ctx.devices.push(ctx.c);
  await settle(ctx, [ctx.a, ctx.c]);
  return ctx;
}

// 1. Both owner devices edit a product's price offline: the later edit wins on both, and the name
// changed on the other device (a different field) is kept.
async function sameFieldTwoDevicesOffline(ctx) {
  const { a, c } = ctx;
  const sugar = await on(a, () => createProduct({ name: "Sugar", price: "10", cost: "8" }));
  await settle(ctx, [a, c]);
  await on(a, () => updateProduct(sugar.id, { name: "Sugar 1kg", price: "11" }));
  await tick();
  await on(c, () => updateProduct(sugar.id, { name: "Sugar", price: "12" }));
  // The later edit is pushed first, the older one arrives after it.
  await sync(c, ctx.shopId, c.transport, { quiet: true });
  await settle(ctx, [a, c]);
  const [onA, onC] = [await a.database.products.get(sugar.id), await c.database.products.get(sugar.id)];
  check("1 the later price wins on both devices", onA?.defaultPricePesewas === 1200 && onC?.defaultPricePesewas === 1200, `A=${onA?.defaultPricePesewas} C=${onC?.defaultPricePesewas}`);
  check("1 the name changed on the other device is kept", onA?.name === "Sugar 1kg" && onC?.name === "Sugar 1kg", `A=${onA?.name} C=${onC?.name}`);
  check("1 the cost nobody changed stays", onA?.cost_price_pesewas === 800 && onC?.cost_price_pesewas === 800);
}

const SCENARIOS = [
  ["1 same field, two devices offline", sameFieldTwoDevicesOffline]
];

async function main() {
  console.log(`Sync chaos end-to-end against ${BASE}`);
  if (!(await serverUp())) {
    console.error(`No backend answers at ${BASE}. Start it first (see the comment at the top of this file).`);
    process.exit(2);
  }
  const ctx = await setup();
  for (const [title, run] of SCENARIOS) {
    console.log(`\n--- ${title}`);
    try {
      await run(ctx);
    } catch (error) {
      check(`${title}: the scenario ran to the end`, false, String(error?.stack ?? error).split("\n").slice(0, 3).join(" | "));
    }
  }
  console.log("");
  for (const device of ctx.devices) device.database.close();
  appDb.close();
  finish();
}

main().catch((error) => {
  console.error("The chaos run stopped:", error);
  process.exit(1);
});
