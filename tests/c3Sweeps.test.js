import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, test } from "node:test";
import { db } from "../src/db/db.js";
import { whatsAppDigits } from "../src/lib/openWhatsApp.js";
import { toInternationalPhone } from "../src/lib/phoneNumber.js";
import { saveReceivingNumber } from "../src/pos/momoConfig.js";
import { normalizeWhatsAppPhone } from "../src/utils/whatsapp.js";
import { flushEffects, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { drawSettings } from "./helpers/settingsPage.js";

// C3 sweeps: phone numbers on screen go through formatPhoneForDisplay; WhatsApp takes its number from
// phoneNumber.js with the same rule as before; a field error is linked to its field.

globalThis.HTMLElement ??= class {};

const nodes = (tree) => [...walk(tree)].filter((node) => node.props);
const inputs = (tree) => nodes(tree).filter((node) => node.type === "input" || node.type === "textarea");
function type(view, input, value) {
  input.props.onChange({ target: { value } });
  view.rerender();
}
function submit(view) {
  nodes(view.tree).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  view.rerender();
}
function tap(view, label) {
  const found = nodes(view.tree).filter((node) => (node.type === "button" || /Button$/.test(node.type?.name ?? "")) && (label instanceof RegExp ? label.test(textOf(node).trim()) : textOf(node).trim() === label)).at(-1);
  found.props.onClick({ preventDefault() {}, stopPropagation() {} });
  view.rerender();
}

// The field is marked wrong and one of the lines it is described by is the alert on screen.
function assertLinked(view, input, message) {
  assert.equal(input.props["aria-invalid"], true, "aria-invalid");
  const ids = (input.props["aria-describedby"] ?? "").split(" ");
  const line = nodes(view.tree).find((node) => typeof node.type === "string" && ids.includes(node.props.id) && node.props.role === "alert");
  assert.ok(line, `no alert with the id ${ids.join(" ")}`);
  assert.match(textOf(line), message);
}
function assertNotMarked(...fields) {
  for (const field of fields) assert.ok(!field.props["aria-invalid"], "marked wrong without an error");
}

async function open(file, name, props) {
  const module = await loadJsx(file);
  return render({ type: module[name], props: { onBack() {}, onNavigate() {}, onUpdateParams() {}, onClose() {}, ...props } });
}

test("MoMo number (63) links to its error", async () => {
  const view = await open("src/pos/MoMoSettings.jsx", "PaymentSettings", { params: { momoSettingsDraft: { enabled: true } } });
  const field = () => inputs(view.tree).find((node) => node.props["aria-label"] === "My MoMo number");
  type(view, field(), "123");
  assertNotMarked(field());
  tap(view, "Save");
  assertLinked(view, field(), /valid mobile number/);
  type(view, field(), "0241234567");
  assertNotMarked(field());
});

test("Settings shop name links to its error", async () => {
  const view = await open("src/pos/SettingsScreens.jsx", "SettingsProfitTools", { shopName: "Ama Shop", params: { shopNameDraft: "" } });
  await drawSettings(view); // the rows are drawn once every answer is read (sweep_30b point 25)
  assertNotMarked(inputs(view.tree)[0]);
  submit(view);
  assertLinked(view, inputs(view.tree)[0], /shop name/);
});

test("New person: the name and the Ghana Card number link to their errors", async () => {
  const view = await open("src/pos/CreditScreens.jsx", "default", { route: "NewPerson", params: { amountPesewas: 800 } });
  submit(view);
  assertLinked(view, inputs(view.tree)[0], /name/);
  assertNotMarked(inputs(view.tree)[2]);
  type(view, inputs(view.tree)[0], "Kofi");
  type(view, inputs(view.tree)[2], "GHA-12");
  submit(view);
  assertLinked(view, inputs(view.tree)[2], /Ghana Card/);
  assertNotMarked(inputs(view.tree)[0]);
});

test("Edit contact and Edit supplier link their errors", async () => {
  const contact = await open("src/pos/CustomerContactEditor.jsx", "default", { customer: { id: 1, name: "Kofi", phone: "" } });
  type(contact, inputs(contact.tree)[1], "GHA-12");
  submit(contact);
  assertLinked(contact, inputs(contact.tree)[1], /Ghana Card/);

  const supplier = await open("src/pos/SupplierEditor.jsx", "default", { supplier: { id: "s-1", name: "Kofi", phone: "" } });
  type(supplier, inputs(supplier.tree)[0], "");
  submit(supplier);
  assertLinked(supplier, inputs(supplier.tree)[0], /name/i);
});

test("44 Money spent and 45 Stock on credit: amount and supplier name link to their errors", async () => {
  const spent = await open("src/pos/SupplierScreens.jsx", "SpentMoney", { params: {} });
  tap(spent, "No");
  assertLinked(spent, inputs(spent.tree)[0], /amount/);

  setLiveQuery(() => []);
  try {
    const stock = await open("src/pos/SupplierScreens.jsx", "StockOnCredit", { params: { amountPesewas: 8000, category: "stock" } });
    tap(stock, "Save");
    const name = () => inputs(nodes(stock.tree).find((node) => node.props["data-new-supplier-fields"] !== undefined))[0];
    assertLinked(stock, name(), /name/);
    type(stock, inputs(stock.tree)[0], "90");
    assertLinked(stock, inputs(stock.tree)[0], /./);
  } finally {
    setLiveQuery(null);
  }
});

test("New item: name and price link to the error, one at a time", async () => {
  const view = await open("src/pos/ItemScreens.jsx", "default", { route: "NewItem", params: {} });
  submit(view);
  assertLinked(view, inputs(view.tree)[0], /item name/);
  assertNotMarked(inputs(view.tree)[1]);
  type(view, inputs(view.tree)[0], "Bread");
  type(view, inputs(view.tree)[1], "0.00");
  submit(view);
  assertLinked(view, inputs(view.tree)[1], /item price/);
  assertNotMarked(inputs(view.tree)[0]);
});

test("Split amount links to its error", async () => {
  const view = await open("src/pos/SplitPayment.jsx", "default", { totalPesewas: 800, totalLabel: "Total", doneLabel: "Done", onDone() {}, onMoMo() {} });
  tap(view, /^MoMo$/);
  const field = () => inputs(view.tree).find((node) => node.props.id === "split-draft-amount");
  type(view, field(), "9");
  tap(view, "Save");
  assertLinked(view, field(), /left to pay/);
});

test("Add a person and Sign in: a server line about the phone or PIN is linked", async () => {
  const phoneField = await open("src/pos/AuthForm.jsx", "AuthPhoneField", { label: "Phone", value: "241234567", onChange() {}, check: { showError: false, onBlur() {} }, errorId: "staff-phone-in-use" });
  const phone = inputs(phoneField.tree)[0];
  assert.equal(phone.props["aria-invalid"], true);
  assert.equal(phone.props["aria-describedby"], "staff-phone-in-use");

  const pinField = await open("src/pos/PinField.jsx", "default", { label: "PIN", value: "", onChange() {}, ariaInvalid: true, describedBy: "choose-pin-error" });
  const pin = inputs(pinField.tree)[0];
  assert.equal(pin.props["aria-invalid"], true);
  assert.equal(pin.props["aria-describedby"], "choose-pin-error");
  assert.ok(nodes(pinField.tree).filter((node) => node.props["data-pin-box"] !== undefined).every((box) => !/#B91C1C|status-error|status-red/.test(box.props.className)), "the boxes look as before");

  const { refusedField } = await loadJsx("src/pos/AuthForm.jsx");
  assert.equal(refusedField({ kind: "field", field: "newPin" }, "pin", "newPin"), true);
  assert.equal(refusedField({ kind: "field", field: "phone" }, "pin"), false);
  assert.equal(refusedField({ kind: "wrong" }, "pin"), false);
});

test("Stock arrived and the item's stock fields link only the bad field", async () => {
  const line = await open("src/pos/StockArrived.jsx", "StockLine", { line: { productId: "p", quantity: ".", cost: "" }, product: { id: "p", name: "Bread", unit: "piece" }, showCost: true, errorField: "quantity", onChange() {}, onRemove() {} });
  assert.equal(inputs(line.tree)[0].props["aria-invalid"], true);
  assert.equal(inputs(line.tree)[0].props["aria-describedby"], "stock-arrived-error");
  assertNotMarked(inputs(line.tree)[1]);

  const stock = await open("src/pos/ItemStockFields.jsx", "default", { values: { counting: true, unit: "piece", count: "", lowAt: "" }, onChange() {}, errorField: "lowAt", errorId: "item-error" });
  const low = inputs(stock.tree).find((node) => node.props["data-stock-low"] !== undefined);
  assert.equal(low.props["aria-describedby"], "item-error");
  assertNotMarked(inputs(stock.tree).find((node) => node.props["data-stock-count"] !== undefined));
});

// The screens that need a whole session or record to reach their error: every error id is both on a
// line and named by a field.
test("every field error id is on a line and named by a field", () => {
  const pairs = {
    "CreditScreens.jsx": ["today-payment-error", "next-due-date-error", "new-person-error"],
    "DebtCollection.jsx": ["correction-error"],
    "CountStock.jsx": ["count-stock-error"],
    "SupplierScreens.jsx": ["expense-error", "stock-paid-error", "stock-credit-error"],
    "SignInScreens.jsx": ["sign-in-error", "forgot-pin-error", "choose-pin-error"],
    "ConnectShop.jsx": ["connect-error", "new-code-error"],
    "StaffScreens.jsx": ["staff-phone-in-use"],
    "SellerPin.jsx": ["seller-pin-wrong", "seller-pin-wait"]
  };
  for (const [file, ids] of Object.entries(pairs)) {
    const { source } = screens.find((screen) => screen.name === file);
    for (const id of ids) assert.ok(source.split(`"${id}"`).length > 2, `${file}: ${id} is not both set and named`);
  }
});

test("wa.me number: the new path gives what the old one gave for Ghana formats, and refuses the same", () => {
  const good = ["0241234567", "024 123 4567", "024-123-4567", "+233241234567", "+233 24 123 4567", "+233-24-123-4567", "233241234567", "233 24 123 4567", "00233241234567", "241234567", "(024) 123 4567", "  0241234567  "];
  const bad = ["", "   ", "12345", "024123456", "02412345678", "0341234567", "+2348031234567", "024123456a", "233+241234567", "(0241234567", null, undefined, 241234567];
  const oldDigits = (phone) => (typeof phone === "string" ? normalizeWhatsAppPhone(phone, "GH")?.slice(1) : "") || "";
  for (const phone of good) {
    assert.equal(whatsAppDigits(phone, "GH"), "233241234567", phone);
    assert.equal(whatsAppDigits(phone, "GH"), oldDigits(phone), phone);
    assert.equal(toInternationalPhone(phone, "GH"), normalizeWhatsAppPhone(phone, "GH"), phone);
  }
  for (const phone of bad) {
    assert.equal(oldDigits(phone), "", String(phone));
    assert.equal(whatsAppDigits(phone, "GH"), "", String(phone));
    assert.equal(toInternationalPhone(phone, "GH"), null, String(phone));
  }
});

test("the receipt block and the WhatsApp opener use phoneNumber.js, not the WhatsApp check directly", () => {
  for (const path of ["../src/pos/SavedCreditReceiptActions.jsx", "../src/lib/openWhatsApp.js"]) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.doesNotMatch(source, /normalizeWhatsAppPhone/, path);
    assert.match(source, /toInternationalPhone\(/, path);
  }
});

after(async () => {
  db.close();
  await db.delete();
});

const posDirectory = new URL("../src/pos/", import.meta.url);
const screens = readdirSync(posDirectory)
  .filter((name) => name.endsWith(".jsx"))
  .map((name) => ({ name, source: readFileSync(new URL(name, posDirectory), "utf8") }));

// A stored number written straight into JSX text: ">{x.phone}", "to {phone || …}", "{config.receivingNumber}".
// Props (value={phone}), calls (formatPhoneForDisplay(phone)) and destructuring do not match.
const RAW_IN_TEXT = /(?:>|[A-Za-z’:·] |^\s*)\{\s*(?:\w+\??\.)*(?:phone|number|\w+Phone|\w+Number)\s*(?:\}(?!\s*=)|\|\||\?\?)/gm;

test("no screen writes a raw stored phone number into its text", () => {
  const offenders = screens.flatMap(({ name, source }) => (source.replace(/^import .*$/gm, "").match(RAW_IN_TEXT) ?? []).map((found) => `${name}: ${found.trim()}`));
  assert.deepEqual(offenders, []);
});

test("the scan catches the raw forms it is there for", () => {
  for (const raw of ["<p>{person.phone}</p>", "request to {phone || \"x\"}", "<p>{config.receivingNumber || \"x\"}</p>"]) {
    assert.ok(raw.match(RAW_IN_TEXT), raw);
  }
});

async function screenText(component, props, env = {}, file = "src/pos/MoMoScreens.jsx") {
  const module = await loadJsx(file, env);
  const view = render({ type: module[component], props });
  if (component !== "MoMoWaiting") {
    flushEffects(view);
    await new Promise((resolve) => setTimeout(resolve, 80));
    view.rerender();
  }
  return textOf(view.tree);
}

function assertGrouped(text, raw) {
  assert.ok(text.includes("024 412 3456"), text);
  assert.ok(!text.includes(raw), `the raw number ${raw} is on screen`);
}

test("62: My MoMo number is grouped like the shop country's example", async () => {
  await saveReceivingNumber({ enabled: true, number: "0244123456", network: "MTN" });
  const text = await screenText("MoMoDirect", { params: { amountPesewas: 500 }, onBack() {}, onConfirm() {} });
  assertGrouped(text, "0244123456");
});

test("Waiting for customer: the number is grouped, not shown as typed", async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  const text = await screenText("MoMoWaiting", { params: { phone: "+233244123456", amountPesewas: 500 }, onCancel() {} }, {}, "src/pos/MoMoRequestScreens.jsx");
  assertGrouped(text, "+233244123456");
});

test("Send to StoreKeeper: the receiving number is grouped", async () => {
  const text = await screenText("PlanPayMoMo", { onBack() {}, onNavigate() {} }, { VITE_STOREKEEPER_RECEIVING_NUMBER: "+233244123456" }, "src/pos/PlanScreens.jsx");
  assertGrouped(text, "+233244123456");
});
