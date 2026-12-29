import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import * as momoConfig from "../src/pos/momoConfig.js";
import { getPreference, setShopSettings } from "../src/db/preferences.js";
import { forgetMetaCache } from "../src/db/meta.js";
import { fieldPlaceholder } from "../src/pos/fieldPlaceholder.js";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  await db.settings.clear();
  // 1H-2: the number and network are fields of the shop record.
  await db.shop.clear();
});

const momoSource = ["MoMoScreens", "MoMoRequestScreens"].map((file) => readFileSync(new URL(`../src/pos/${file}.jsx`, import.meta.url), "utf8")).join("");
const momoSettingsSource = readFileSync(new URL("../src/pos/MoMoSettings.jsx", import.meta.url), "utf8");
const settingsSource = readFileSync(new URL("../src/pos/SettingsScreens.jsx", import.meta.url), "utf8");
function section(source, start, end) {
  const from = source.indexOf(`export function ${start}`);
  const to = source.indexOf(`export function ${end}`);
  assert.ok(from >= 0 && to > from, `${start} not found`);
  return source.slice(from, to);
}
async function log() {
  return JSON.parse((await db.settings.get("momoReceivingNumberLog"))?.value ?? "[]");
}

// A1: a shop setting reads the shop's ids inside its transaction, so even on the first save after a
// reload (ids not read yet) it keeps its place: the later save of the same field wins, both once.
test("two shop setting saves started together land once each, in the order started, on the first save after a reload", async () => {
  forgetMetaCache();
  await Promise.all([
    setShopSettings({ momoReceivingNumber: "0241111111", momoReceivingNetwork: "MTN" }),
    momoConfig.saveReceivingNumber({ enabled: true, number: "055 222 2222", network: "Telecel" })
  ]);
  assert.equal(await getPreference("momoReceivingNumber"), "0552222222");
  assert.equal(await getPreference("momoReceivingNetwork"), "Telecel");
  assert.deepEqual((await log()).map(({ oldNumber, newNumber }) => [oldNumber, newNumber]), [["0241111111", "0552222222"]]);
});

test("5b: the receiving number accepts Ghana mobile formats and stores them as 0XXXXXXXXX", () => {
  const { normalizeReceivingNumber } = momoConfig;
  assert.equal(typeof normalizeReceivingNumber, "function");
  assert.equal(normalizeReceivingNumber("024 123 4567"), "0241234567");
  assert.equal(normalizeReceivingNumber("+233 24 123 4567"), "0241234567");
  assert.equal(normalizeReceivingNumber("233241234567"), "0241234567");
  assert.equal(normalizeReceivingNumber("0551234567"), "0551234567");
  for (const bad of ["", "12345", "0301234567", "02412345678", "024-123-456x", "+44 7700 900123"]) {
    assert.equal(normalizeReceivingNumber(bad), null, bad);
  }
});

test("5b: the confirmation shows the number masked", () => {
  assert.equal(momoConfig.maskPhoneNumber("0241234567"), "024 ••• 4567");
});

test("5b: saving rejects an invalid number or network and writes nothing", async () => {
  await assert.rejects(momoConfig.saveReceivingNumber({ enabled: true, number: "12345", network: "MTN" }), /valid mobile number/);
  await assert.rejects(momoConfig.saveReceivingNumber({ enabled: true, number: "0241234567", network: "Vodafone" }), /network/);
  assert.equal(await getPreference("momoReceivingNumber"), null);
  assert.deepEqual(await log(), []);
});

test("5b: each change is recorded with old number, new number and time; an unchanged save adds nothing", async () => {
  await momoConfig.saveReceivingNumber({ enabled: true, number: "024 123 4567", network: "MTN" });
  assert.equal(await getPreference("momoReceivingNumber"), "0241234567");
  assert.equal(await getPreference("momoReceivingNetwork"), "MTN");
  await momoConfig.saveReceivingNumber({ enabled: true, number: "0241234567", network: "MTN" });
  await momoConfig.saveReceivingNumber({ enabled: true, number: "0551234567", network: "Telecel" });
  await momoConfig.saveReceivingNumber({ enabled: false, number: "", network: "Telecel" });
  const entries = await log();
  assert.equal(entries.length, 3);
  assert.deepEqual(entries.map(({ oldNumber, newNumber, oldNetwork, newNetwork }) => ({ oldNumber, newNumber, oldNetwork, newNetwork })), [
    { oldNumber: "", newNumber: "0241234567", oldNetwork: "", newNetwork: "MTN" },
    { oldNumber: "0241234567", newNumber: "0551234567", oldNetwork: "MTN", newNetwork: "Telecel" },
    { oldNumber: "0551234567", newNumber: "", oldNetwork: "Telecel", newNetwork: "Telecel" }
  ]);
  assert.ok(entries.every((entry) => Number.isFinite(Date.parse(entry.changedAt))));
  assert.equal(await getPreference("momoReceivingNumber"), "");
});

test("5b: screen 63 has the My MoMo number input and the Network selector from the contract", async () => {
  // The rendered screen, with the switch already on (as a draft), not the source text.
  const { PaymentSettings } = await loadJsx("src/pos/MoMoSettings.jsx");
  const view = render({ type: PaymentSettings, props: { params: { momoSettingsDraft: { enabled: true } }, onBack() {}, onNavigate() {}, onUpdateParams() {} } });
  const number = () => [...walk(view.tree)].find((node) => node.type === "input" && node.props?.["aria-label"] === "My MoMo number");
  assert.ok(number(), "found by its accessible name");
  assert.equal(number().props.type, "tel");
  assert.equal(number().props.inputMode, "tel", "the phone keypad");
  assert.equal(number().props.placeholder, fieldPlaceholder("phone"));
  number().props.onChange({ target: { value: "024 123 4567" } });
  view.rerender();
  assert.equal(number().props.value, "024 123 4567", "the typed number is shown");
  const fieldset = [...walk(view.tree)].find((node) => node.type === "fieldset" && [...walk(node)].some((child) => child.type === "legend" && textOf(child) === "Network"));
  assert.ok(fieldset, "the Network selector with its legend");
  const choices = [...walk(fieldset)].filter((node) => node.type === "button" && "aria-pressed" in (node.props ?? {})).map((node) => textOf(node));
  assert.deepEqual(choices, [...momoConfig.RECEIVING_NETWORKS]);
});

test("5b: screen 63 asks for a masked confirmation before saving a new number", () => {
  const settings = section(momoSettingsSource, "PaymentSettings", "MoMoSetup");
  assert.match(settings, /maskPhoneNumber\(/);
  assert.match(settings, /Yes, save/);
  assert.match(settings, /saveReceivingNumber\(/);
  assert.doesNotMatch(settings, /setPreference\("momoReceivingNumber"/, "the number must only be saved through saveReceivingNumber");
});

test("5b: screen 62 Received stays disabled until a number is set", () => {
  const direct = section(momoSource, "MoMoDirect", "MoMoPayment");
  assert.match(direct, /disabled=\{saving \|\| !settings\.number\}/);
  assert.match(direct, /if \(savingRef\.current \|\| !settings\.number\) return;/);
  // 14 Nov 2026: no text path to Settings; a set-up card with a button that opens 63 instead.
  assert.match(direct, /Your MoMo number is not set up yet/);
  assert.match(direct, /Set up MoMo number/);
  assert.doesNotMatch(direct, /Set your MoMo number in Settings first|Menu 203A/);
});

test("5b: Settings shows MoMo payments (63) without the subscription flag; My plan (64) stays behind it", () => {
  const block = settingsSource.slice(settingsSource.indexOf("{subscriptionEnabled && ("), settingsSource.indexOf("</section>", settingsSource.indexOf("{subscriptionEnabled && (")));
  assert.doesNotMatch(block, /onOpenMomoSettings/);
  assert.match(block, /onClick=\{onOpenPlan\}/);
  assert.match(settingsSource, /onClick=\{onOpenMomoSettings\}/);
});
