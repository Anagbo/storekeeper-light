import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { getCreditReason } from "../src/lib/creditReason.js";
import { nameWithQuantity } from "../src/lib/quantity.js";
import { loadCustomerHistory } from "../src/utils/loadCustomerDebtHistory.js";
import { getCreditReasonCase, getSaleCreditReason } from "../src/pos/creditDraft.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { productIdFor, saleLine } from "./helpers/builders.js";

// Wiring 18 FOR LISTS EVERY LINE OF THE SALE and 72 FOR ON THE SIGNED NOTE (14 Dec 2026, ITEM 22): a
// credit sale with items AND a typed Other amount names every line in For, the Other amount line
// included, in the order of Review and pay (typed amount first). The owner's two sales from the phone.

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  await Promise.all([db.debts, db.customers, db.transactions, db.payments, db.saveAttempts].filter(Boolean).map((table) => table.clear()));
});

const OTHER = (pesewas) => saleLine({ productId: null, name: "Other amount", unitPricePesewas: pesewas });
const MAIZE = saleLine({ productId: productIdFor(1), name: "Maize", unitPricePesewas: 300 });
const SALT = saleLine({ productId: productIdFor(2), name: "Salt", unit: "pack", unitPricePesewas: 400 });
const TYRE = saleLine({ productId: productIdFor(3), name: "Motorbike tyre 130/70-12", unitPricePesewas: 4500 });
const BREAD = saleLine({ productId: productIdFor(4), name: "Bread", unitPricePesewas: 200 });
const SET_1 = [OTHER(200), MAIZE, SALT];
const SET_2 = [OTHER(500), TYRE, BREAD];
const total = (lines) => lines.reduce((sum, line) => sum + line.unitPricePesewas * (line.quantityMilli / 1000), 0);

async function forOn18(saleItems, amountPesewas = total(saleItems)) {
  const { default: CreditScreens } = await loadJsx("src/pos/CreditScreens.jsx");
  const view = render({ type: CreditScreens, props: {
    route: "WhenWillTheyPay",
    params: { amountPesewas, customer: { name: "Ben", nameLower: "ben" }, saleItems },
    onBack() {}, onNavigate() {}, onUpdateParams() {}, onReturnToSplit() {}, onSaveCredit() {}
  } });
  const nodes = [...walk(view.tree)];
  const row = nodes.find((node) => node.props?.["data-credit-for"] !== undefined);
  return { forText: row ? textOf(row).replace(/^For/, "") : null, field: nodes.some((node) => node.type === "input") };
}

test("18: items plus a typed Other amount: For names every line, the Other amount line first, and they add up", async () => {
  for (const [lines, expected] of [[SET_1, "Other amount, Maize, Salt × 1 pack"], [SET_2, "Other amount, Motorbike tyre 130/70-12, Bread"]]) {
    const { forText, field } = await forOn18(lines);
    assert.equal(forText, expected);
    assert.equal(field, false, "no What for? field for a sale with items");
    assert.deepEqual(forText.split(", "), lines.map((line) => nameWithQuantity(line.name, line.quantityMilli, line.unit)), "every line, in the order of Review and pay");
    assert.equal(total(lines), lines === SET_1 ? 900 : 5200, "the named lines add up to the amount");
  }
});

test("18: items without an Other amount read as today; a keypad-only sale keeps the field (No reason written)", async () => {
  assert.equal((await forOn18([MAIZE, SALT])).forText, "Maize, Salt × 1 pack");
  assert.equal((await forOn18([saleLine({ productId: productIdFor(5), name: "Rice", quantity: 2, unitPricePesewas: 500 }), saleLine({ productId: productIdFor(6), name: "Water", quantity: 3, unitPricePesewas: 100 })])).forText, "Rice × 2, Water × 3");
  const keypad = await forOn18([OTHER(800)]);
  assert.equal(keypad.forText, null, "no For row");
  assert.equal(keypad.field, true, "the What for? field");
  assert.deepEqual(getCreditReasonCase({ saleItems: [OTHER(800)] }), { kind: "field", text: "" });
  assert.equal(getSaleCreditReason({ saleItems: SET_2 }), "", "a sale with items saves no typed reason; the lines are the reason");
});

async function saveSet2() {
  // As PosApp saves a credit sale (note: every line with its quantity).
  return recordCreditSale({
    name: "Ben", amountPesewas: 5200, saleItems: SET_2,
    note: SET_2.map((line) => nameWithQuantity(line.name, line.quantityMilli, line.unit)).join(", "),
    creditReason: getSaleCreditReason({ saleItems: SET_2 })
  });
}

test("the saved credit, 72 and the history read every line; amounts and the debt are unchanged", async () => {
  const result = await saveSet2();
  const event = await db.transactions.get(result.transactionId);
  const expected = "Other amount, Motorbike tyre 130/70-12, Bread";
  assert.deepEqual(JSON.parse(event.items_json).map((line) => line.name), ["Other amount", "Motorbike tyre 130/70-12", "Bread"], "the record keeps every line");
  assert.equal(getCreditReason(event), expected);
  assert.equal(result.amountPesewas, 5200);
  assert.equal(result.addedDebtPesewas, 5200);
  assert.equal(result.totalDebtPesewas, 5200, "the debt is the sale");

  const { default: CustomerSignature } = await loadJsx("src/pos/CustomerSignature.jsx");
  setLiveQuery(() => ({ event, debt: null }));
  let tree;
  try {
    tree = render({ type: CustomerSignature, props: { params: { transactionId: event.id }, onFinish() {}, shopName: "My shop" } }).tree;
  } finally {
    setLiveQuery(null);
  }
  const forRow = [...walk(tree)].find((node) => node.props?.["data-sign-detail"] !== undefined && textOf(node).startsWith("For"));
  assert.ok(forRow, "a For row on 72");
  assert.equal(textOf(forRow), `For${expected}`, "72 For names every line");

  const { events } = await loadCustomerHistory(result.customerId, "Ben");
  assert.equal(events.find((row) => row.type === "credit")?.reason, expected, "the history row reads the same text");
});

test("a saved keypad-only Other amount credit still reads as no reason", async () => {
  const result = await recordCreditSale({ name: "Ama", amountPesewas: 800, saleItems: [OTHER(800)], note: "Other amount" });
  assert.equal(getCreditReason(await db.transactions.get(result.transactionId)), "");
});
