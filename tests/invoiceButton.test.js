import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.invoice: the button on Sale recorded (30) for a part-paid credit sale. Saved as credit (31), the
// customer's page and the sheet itself are in invoiceEdge.test.js.
globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
let m;
before(async () => {
  m = await loadJsx("tests/helpers/invoiceEntry.js");
});
after(() => { m?.db.close(); m?.appDb.close(); });

const PART_PAID = {
  id: "sale-1", type: "installment_sale", paymentType: "credit", payment_method: "cash", amountPesewas: 5000, total_amount: 5000,
  cashReceivedPesewas: 2000, momoReceivedPesewas: 0, creditExtendedPesewas: 3000, customer_name: "Kofi", items_json: "[]",
  createdAt: new Date(2026, 11, 22, 14, 35).getTime(), invoice_no: "INV-K7M2-A-0001"
};
const has30 = (transaction) => /Invoice/.test(textOf(render({ type: m.SaleRecorded, props: { transaction, shopName: "Ama’s Shop", onDone() {}, onNewSale() {} } }).tree));

test("30: a part-paid credit sale has Invoice; without a number, and a cash sale, none", () => {
  assert.equal(has30(PART_PAID), true);
  assert.equal(has30({ ...PART_PAID, invoice_no: undefined }), false);
  assert.equal(has30({ ...PART_PAID, type: "sale", paymentType: "cash", cashReceivedPesewas: 5000, creditExtendedPesewas: 0, invoice_no: undefined }), false);
});

test("30 on the phone: Invoice is full width; anywhere else it stops at 240px", () => {
  const classes = (element) => [...walk(render(element).tree)].find((node) => node.type === "button" && node.props["data-invoice-button"] !== undefined).props.className.split(/\s+/);
  const on30 = classes({ type: m.SaleRecorded, props: { transaction: PART_PAID, shopName: "Ama’s Shop", onDone() {}, onNewSale() {} } });
  assert.ok(on30.includes("w-full") && !on30.some((name) => name.startsWith("max-w-")), on30.join(" "));
  assert.ok(classes({ type: m.InvoiceButton, props: { saleId: "sale-1", invoiceNo: "INV-K7M2-A-0001" } }).includes("max-w-60"));
});

test("the button asks can(\"invoices\")", async () => {
  const { id: shopId } = await m.startShops();
  await m.getMeta();
  const shown = () => /Invoice/.test(textOf(render({ type: m.InvoiceButton, props: { saleId: "sale-1", invoiceNo: "INV-K7M2-A-0001" } }).tree));
  const account = (role, capabilities) => m.rememberShopAccounts([shopId], { userId: "u-1", role, capabilities, limits: {}, planId: "p" }, { replace: true });
  await account("salesperson", ["sell", "invoices"]);
  assert.equal(shown(), true);
  await account("owner", m.CAPABILITIES.filter((name) => name !== "invoices"));
  assert.equal(shown(), false);
});
