import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { saleFigures } from "../src/pos/returns/returnRules.js";
import { returnLines, stepMilli } from "../src/pos/returns/useSaleReturns.js";
import { saleLine } from "./helpers/builders.js";
import { loadJsx, textOf, walk } from "./helpers/renderJsx.js";
import { becomeRole, freshShop, goTo, has, openAs, reloadQueries } from "./helpers/roleApp.js";

// Returning goods of a sale (2.5.0), the real PosApp: who sees Return items on 30, the two messages, the three screens,
// what the save is given, the credit view from the customer's page, Undo this sale, and the two settings on 47.
const DAY = 86_400_000;
let app = null;
let originals = null;
let m;
let shopId;
let items;

afterEach(() => {
  if (originals) Object.assign(m.screenLoaders, originals);
  originals = null;
  app?.unmount();
  app?.restoreConsole();
  app = null;
});

async function shop() {
  ({ m, shopId } = await freshShop());
  items = {};
  for (const [name, pricePesewas] of [["Tyre", 4500], ["Bread", 1200]]) items[name] = await m.products.createProduct({ name, pricePesewas });
}
const line = (name, quantity, unitPricePesewas) => saleLine({ productId: items[name].id, name, quantity, unitPricePesewas });
const twoLines = () => [line("Tyre", 6, 4500), line("Bread", 2, 1200)];
const sell = (fields = {}) => m.sales.recordCashSale({ amountPesewas: 29_400, saleItems: twoLines(), ...fields });
// The owner's setting, so saved as the owner.
const allow = async (returnsSalespersonsAllowed) => { await becomeRole(m, shopId, "owner"); await m.shops.updateShopFields({ returnsSalespersonsAllowed }); };
const nodes = () => [...walk(app.view.tree)].filter((node) => node.props);
const by = (mark, value = "") => nodes().find((node) => typeof node.type === "string" && node.props[mark] === value) ?? null;
const all = (mark, value = "") => nodes().filter((node) => typeof node.type === "string" && node.props[mark] === value);
const press = async (node) => { assert.ok(node, "the control is there"); assert.ok(!node.props.disabled, "and is not off"); node.props.onClick({ preventDefault() {} }); await app.settle(); };
const question = () => nodes().find((node) => node.props.role === "alertdialog" && typeof node.type === "string") ?? null;
const answer = (words) => [...walk(question())].find((node) => node.type === "button" && textOf(node).trim() === words);
const again = async () => { reloadQueries(); await app.settle(); };
const returns = () => m.db.transactions.where("type").equals("return").toArray();
const view = (id, params = {}) => goTo(app, "SaleRecorded", { viewSaleId: id, ...params });
async function openSale(role, id, params) {
  app?.unmount();
  app?.restoreConsole();
  app = await openAs(m, shopId, role);
  await view(id, params);
}

test("the button on 30: the owner always, a salesperson only with the switch on, a viewer never, a keypad sale never", async () => {
  await shop();
  const sold = await sell();
  const keypad = await m.sales.recordCashSale({ amountPesewas: 500 });
  await openSale("owner", sold.id);
  assert.ok(by("data-return-items"), "the owner");
  await openSale("owner", keypad.id);
  assert.equal(by("data-return-items"), null, "no lines, no button");
  await openSale("salesperson", sold.id);
  assert.equal(by("data-return-items"), null, "the switch is off");
  await allow(true);
  await openSale("salesperson", sold.id);
  assert.ok(by("data-return-items"), "the switch is on");
  await openSale("viewer", sold.id);
  assert.equal(by("data-return-items"), null, "a viewer only looks");
  assert.equal(has(app, /Return items/), false);
});

test("a viewer’s phone never asks for the file of the return screens, and Sell does not either", async () => {
  await shop();
  const sold = await sell();
  originals = { ...m.screenLoaders };
  let asked = 0;
  m.screenLoaders.returns = () => { asked += 1; return originals.returns(); };
  await openSale("viewer", sold.id);
  assert.match(app.text(), /₵294\.00/, "the sale is shown");
  assert.equal(by("data-return-items"), null, "no button for a viewer");
  assert.equal(asked, 0);
  app.unmount();
  app.restoreConsole();
  app = await openAs(m, shopId, "owner");
  await app.toSell();
  assert.equal(asked, 0, "not for Sell");
});

test("too old for a salesperson, and everything returned: the button is there and says why instead of opening", async () => {
  await shop();
  const old = await sell({ now: Date.now() - 15 * DAY });
  await allow(true);
  await openSale("salesperson", old.id);
  await press(by("data-return-items"));
  assert.equal(textOf(by("data-return-refused")), "This sale is too old for you to return. Ask the owner.");
  assert.equal(all("data-return-line").length, 0, "not opened");
  await openSale("owner", old.id);
  await press(by("data-return-items"));
  assert.equal(all("data-return-line").length, 2, "no limit for the owner");
  for (const card of [0, 1]) for (let i = 0; i < [6, 2][card]; i += 1) await press(all("data-return-more")[card]);
  await press(by("data-return-next"));
  await press(by("data-return-record"));
  await openSale("owner", old.id);
  await press(by("data-return-items"));
  assert.equal(textOf(by("data-return-refused")), "Everything on this sale was already returned.");
});

test("a cash sale: two of six and one of two, one of them damaged, by MoMo; then undone", async () => {
  await shop();
  const sold = await sell();
  await openSale("owner", sold.id);
  assert.ok(nodes().some((node) => node.props["data-sale-undo"] !== undefined), "Undo this sale is there");
  await press(by("data-return-items"));
  assert.equal(by("data-return-next").props.disabled, true, "nothing chosen");
  assert.match(app.text(), /₵45\.00 each/);
  assert.match(app.text(), /Sold 6/);
  await press(all("data-return-more")[0]);
  await press(all("data-return-more")[0]);
  await press(all("data-return-more")[1]);
  assert.match(textOf(by("data-money-back")), /₵102\.00/);
  await press(by("data-return-next"));
  assert.equal(all("data-return-where").length, 2);
  assert.match(app.text(), /Tyre ×\s2/);
  await press(all("data-return-choice", "damaged")[1]);
  assert.match(textOf(by("data-return-row", "paid-back")), /^Money back₵102\.00$/, "no named customer");
  assert.equal(by("data-return-row", "off-debt"), null);
  await press(by("data-return-choice", "momo"));
  assert.equal((await returns()).length, 0, "nothing saved before Record return");
  await press(by("data-return-record"));
  const [saved] = await returns();
  assert.deepEqual(JSON.parse(saved.lines_json).map(({ lineIndex, quantityMilli, destination }) => [lineIndex, quantityMilli, destination]), [[0, 2000, "shelf"], [1, 1000, "damaged"]]);
  assert.deepEqual([saved.paidBackPesewas, saved.paidBackMethod, saved.offDebtPesewas], [10_200, "momo", 0]);
  await again();
  assert.match(app.text(), /Return recorded/);
  assert.match(textOf(by("data-return-row", "line-0")), /Tyre ×\s2Back on the shelf/);
  assert.match(textOf(by("data-return-row", "line-1")), /Bread ×\s1Damaged/);
  assert.match(textOf(by("data-return-row", "paid-back")), /Refunded \(MoMo\)₵102\.00/);
  assert.equal(by("data-return-row", "now-owes"), null, "a cash sale owes nothing");
  assert.doesNotMatch(app.text(), /cost|profit/i);

  // While the return stands the sale cannot be undone, on the screen or by the save.
  await press(by("data-return-done"));
  await openSale("owner", sold.id);
  assert.equal(nodes().some((node) => node.props["data-sale-undo"] !== undefined), false, "Undo this sale is hidden");
  await assert.rejects(m.sales.undoCashSale(sold.id, { from: "details" }), { code: "returned" });

  await press(by("data-return-items"));
  assert.match(app.text(), /2 already returned/);
  assert.match(app.text(), /to return \(up to 4\)/);
});

test("Undo this return: on Return recorded, the owner only; then the sale can be undone again", async () => {
  await shop();
  await allow(true);
  const sold = await sell();
  const record = async (role) => {
    await openSale(role, sold.id, { returning: true });
    await press(all("data-return-more")[0]);
    await press(by("data-return-next"));
    await press(by("data-return-record"));
    await again();
    assert.match(app.text(), /Return recorded/);
  };
  await record("salesperson");
  assert.equal(by("data-return-undo"), null, "a salesperson cannot");
  await record("owner");
  const undos = () => m.db.transactions.where("type").equals("return_undo").count();
  await press(by("data-return-undo"));
  assert.match(textOf(question()), /^Undo this return\?/);
  assert.equal(await undos(), 0, "nothing before the answer");
  await press(answer("Cancel"));
  assert.equal(question(), null);
  assert.equal(await undos(), 0, "Cancel changes nothing");
  assert.match(app.text(), /Return recorded/);
  await press(by("data-return-undo"));
  await press(answer("Undo this return"));
  assert.equal(await undos(), 1);
  // The salesperson's return still stands: it is the newest now, and undone too.
  const { undoReturn } = m.returns;
  const [first] = (await returns()).sort((left, right) => left.createdAt - right.createdAt);
  await undoReturn(first.id);
  await openSale("owner", sold.id);
  assert.ok(nodes().some((node) => node.props["data-sale-undo"] !== undefined), "Undo this sale is back");
});

test("a return is undone later from 30: the owner only, the newest first, and Undo this sale is back at the end", async () => {
  await shop();
  await allow(true);
  const sold = await sell();
  const { recordReturn } = m.returns;
  for (const quantityMilli of [1000, 2000]) await recordReturn({ saleId: sold.id, lines: [{ lineIndex: 0, quantityMilli, destination: "shelf" }], method: "cash" });
  await openSale("salesperson", sold.id);
  assert.ok(by("data-return-items"));
  assert.equal(by("data-return-undo"), null, "a salesperson cannot");
  await openSale("owner", sold.id);
  const buttons = nodes().filter(({ type }) => type === "button").map((node) => textOf(node).trim());
  assert.deepEqual(buttons.slice(-2), ["Undo this return", "Return items"], "Return items stays the last");
  for (const left of [1, 0]) {
    await press(by("data-return-undo"));
    await press(answer("Undo this return"));
    await again();
    assert.equal(Boolean(by("data-return-undo")), left > 0, `${left} left`);
  }
  assert.ok(nodes().some((node) => node.props["data-sale-undo"] !== undefined), "Undo this sale is back");
});

test("an item that was deleted: its line says so and its + stays off; the other line can be returned", async () => {
  await shop();
  const sold = await sell();
  await m.products.removeProduct(items.Tyre.id);
  await openSale("owner", sold.id, { returning: true });
  const [tyre, bread] = all("data-return-line");
  assert.match(textOf(tyre), /This item is no longer in your shop\.$/);
  assert.equal(all("data-return-gone").length, 1);
  assert.doesNotMatch(textOf(bread), /no longer/);
  assert.deepEqual(all("data-return-more").map(({ props }) => Boolean(props.disabled)), [true, false]);
});

test("Back: from Where do they go? to Return items with the numbers kept, then to the sale; nothing is saved", async () => {
  await shop();
  const sold = await sell();
  await openSale("owner", sold.id);
  await press(by("data-return-items"));
  await press(all("data-return-more")[0]);
  await press(by("data-return-next"));
  assert.ok(by("data-return-record"));
  await app.phoneBack();
  assert.equal(textOf(all("data-return-quantity")[0]), "1");
  await app.phoneBack();
  assert.ok(by("data-return-items"), "the sale");
  assert.equal((await returns()).length, 0);
});

test("the pieces went back on another phone meanwhile: the words, and Return items with the new numbers", async () => {
  await shop();
  const sold = await sell();
  await openSale("owner", sold.id, { returning: true });
  for (let i = 0; i < 5; i += 1) await press(all("data-return-more")[0]);
  await press(by("data-return-next"));
  const { recordReturn } = m.returns;
  await recordReturn({ saleId: sold.id, lines: [{ lineIndex: 0, quantityMilli: 4000, destination: "shelf" }], method: "cash" });
  await press(by("data-return-record"));
  await again();
  assert.equal(textOf(by("data-return-message")), "This item was already returned on another phone.");
  assert.match(app.text(), /to return \(up to 2\)/);
  assert.equal(textOf(all("data-return-quantity")[0]), "2");
  assert.equal((await returns()).length, 1);
});

test("a part-paid credit sale: its card on the customer’s page opens the credit view; the debt first, the rest is refunded", async () => {
  await shop();
  const { transactionId, debtId } = await m.debts.recordCreditSale({ amountPesewas: 29_400, name: "Yaw Mensah", saleItems: twoLines() });
  await m.debts.recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 25_400 }] });
  app = await openAs(m, shopId, "owner");
  await goTo(app, "DebtorDetail", { debtId, customerName: "Yaw Mensah" });
  await press(by("data-credit-open"));
  const rows = (key) => textOf(by("data-return-row", key));
  assert.deepEqual([rows("total"), rows("paid"), rows("owed")].map((text) => text.replace(/^\D+/, "")), ["294.00", "254.00", "40.00"]);
  assert.match(rows("customer"), /Yaw Mensah/);
  assert.doesNotMatch(app.text(), /cost|profit/i);
  await press(by("data-return-items"));
  await press(all("data-return-more")[0]);
  await press(all("data-return-more")[0]);
  await press(by("data-return-next"));
  assert.match(rows("off-debt"), /^Taken off what Yaw Mensah owes₵40\.00$/);
  assert.match(rows("paid-back"), /^Refunded to Yaw Mensah₵50\.00$/);
  await press(by("data-return-record"));
  await again();
  assert.match(rows("now-owes"), /^Yaw Mensah now owes₵0\.00$/);
  await press(by("data-return-done"));
  await again();
  assert.match(rows("owed"), /₵0\.00/, "back on the credit view");
  assert.deepEqual([rows("total"), rows("returned"), rows("paid")], ["Total₵294.00", "Returned₵40.00", "Paid₵254.00"], "Paid is what was paid, not the money given back");
  // Later, from the sale: the same question, and the sale is as it was.
  await press(by("data-return-undo"));
  assert.match(textOf(question()), /^Undo this return\?/);
  await press(answer("Undo this return"));
  await again();
  assert.equal(by("data-return-row", "returned"), null);
  assert.match(rows("owed"), /₵40\.00/);
  assert.equal(by("data-return-undo"), null, "nothing left to undo");
  assert.ok(by("data-return-items"));
  await app.phoneBack();
  assert.ok(by("data-credit-open"), "and back to the customer’s page");
});

test("all of it off the debt: no Refunded by and no refunded row; a debt added by hand has no card to tap", async () => {
  await shop();
  const { transactionId, debtId } = await m.debts.recordCreditSale({ amountPesewas: 29_400, name: "Ama", saleItems: twoLines() });
  await openSale("owner", transactionId, { returning: true });
  await press(all("data-return-more")[1]);
  await press(by("data-return-next"));
  assert.equal(by("data-return-choice", "cash"), null);
  assert.equal(by("data-return-row", "paid-back"), null);
  await press(by("data-return-record"));
  assert.equal((await returns())[0].paidBackPesewas, 0);
  const debt = await m.db.debts.get(debtId);
  assert.equal(debt.amountPesewas, 28_200);
  const byHand = await m.debtLedger.recordManualDebt({ amountPesewas: 700, name: "Kojo" });
  await press(by("data-return-done"));
  await goTo(app, "DebtorDetail", { debtId: byHand.debt.id, customerName: "Kojo" });
  assert.equal(all("data-credit-row").length, 1);
  assert.equal(by("data-credit-open"), null);
});

test("the settings on 47: the owner’s two rows, saved on the shop; a salesperson and a viewer never see them", async () => {
  await shop();
  app = await openAs(m, shopId, "owner");
  await goTo(app, "SettingsProfitTools");
  const input = nodes().find((node) => node.props.id === "settings-returns-allowed" && node.type === "input");
  assert.equal(input.props.checked, false);
  assert.match(app.text(), /Off: only you can record a return\./);
  assert.equal(textOf(by("data-returns-days-value")), "14");
  await input.props.onChange({ target: { checked: true } });
  await press(nodes().find((node) => node.type === "button" && /^Days to allow returns/.test(textOf(node))));
  const type = async (value) => { nodes().find((node) => node.type === "input" && node.props["aria-label"] === "Days to allow returns").props.onChange({ target: { value } }); await app.settle(); };
  await type("0");
  assert.equal(by("data-returns-days-save").props.disabled, true, "0 cannot be saved");
  await type("30");
  await nodes().find((node) => node.type === "form" && node.props["data-returns-days-form"] !== undefined).props.onSubmit({ preventDefault() {} });
  await app.settle();
  const record = await m.shops.getShopRecord();
  assert.deepEqual([record.returnsSalespersonsAllowed, record.returnsDays], [true, 30]);
  for (const role of ["salesperson", "viewer"]) {
    app.unmount();
    app.restoreConsole();
    app = await openAs(m, shopId, role);
    await goTo(app, "SettingsProfitTools");
    assert.doesNotMatch(app.text(), /record returns|allow returns/, role);
  }
});

test("pure: the days are whole, 1 to 365; the stepper goes by whole pieces and ends on what is left", async () => {
  const { returnsDaysOf } = await loadJsx("src/pos/ReturnsRows.jsx");
  assert.deepEqual(["1", "14", "365", "0", "366", "", "1.5", "-1", "014"].map(returnsDaysOf), [1, 14, 365, null, null, null, null, null, 14]);
  assert.deepEqual([stepMilli(0, 1, 2500), stepMilli(2000, 1, 2500), stepMilli(2500, -1, 2500), stepMilli(1000, -1, 2500), stepMilli(0, -1, 2500)], [1000, 2500, 2000, 0, 0]);
});

test("pure: a deleted item cannot be chosen; a line without an item can", () => {
  const sale = { id: "s", type: "sale", items_json: JSON.stringify([saleLine({ productId: "gone", name: "A", quantity: 2 }), { ...saleLine({ name: "B", quantity: 1 }), productId: null }]) };
  const records = { transactions: [], payments: [] };
  assert.deepEqual(returnLines({ sale, records, products: [] }).map(({ left }) => left), [0, 1000]);
  assert.deepEqual(saleFigures({ ...sale, amountPesewas: 500 }, records), { totalPesewas: 500, returnedPesewas: 0, paidPesewas: 500, correctedPesewas: 0, owedPesewas: 0 });
});

test("pure: Total less Returned less Paid less Corrected is Owed, for each sale of a debt, oldest first", () => {
  const credit = (id, createdAt, amountPesewas, paidNow = 0) => ({ id, type: "sale", debtId: "d", customerId: "c", createdAt, amountPesewas, signedAmountPesewas: amountPesewas - paidNow, items_json: JSON.stringify([{ ...saleLine({ productId: "p", name: "A", quantity: 10, unitPricePesewas: amountPesewas / 10 }) }]) });
  const first = credit("s1", 1, 10_000, 1000);
  const second = credit("s2", 2, 5000);
  const records = {
    transactions: [
      first, second,
      { id: "r1", type: "return", saleId: "s1", debtId: "d", createdAt: 3, offDebtPesewas: 2000, lines_json: JSON.stringify([{ lineIndex: 0, quantityMilli: 2000, refundPesewas: 2000 }]) },
      { id: "c1", type: "debt_adjustment", debtId: "d", createdAt: 5, signedAmountPesewas: -5000 },
      { id: "x1", type: "income_reversal", debtId: "d", createdAt: 7, reversalOf: "p2", signedAmountPesewas: 700 }
    ],
    payments: [
      { id: "p1", debtId: "d", createdAt: 4, signedAmountPesewas: -3000 },
      { id: "p2", debtId: "d", createdAt: 6, signedAmountPesewas: -700 }
    ]
  };
  // s1 owed 9000, 2000 came back: 7000 to clear, by the payment of 3000 and 4000 of the correction. The rest of it goes to s2.
  assert.deepEqual(saleFigures(first, records), { totalPesewas: 10_000, returnedPesewas: 2000, paidPesewas: 4000, correctedPesewas: 4000, owedPesewas: 0 });
  assert.deepEqual(saleFigures(second, records), { totalPesewas: 5000, returnedPesewas: 0, paidPesewas: 0, correctedPesewas: 1000, owedPesewas: 4000 });
});
