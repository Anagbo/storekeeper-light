import assert from "node:assert/strict";
import { test } from "node:test";
import { formatQuantity, lineTotalPesewas, nameWithQuantity, quantityMilliFromCount } from "../src/lib/quantity.js";
import { normalizeSaleItems, totalSaleItemsPesewas } from "../src/lib/saleItems.js";
import { getItemProfit } from "../src/lib/itemProfit.js";
import { buildSaleReceiptMessage } from "../src/pos/saleReceipt.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { productIdFor, saleLine } from "./helpers/builders.js";
import { screenMoney } from "./helpers/money.js";

// Data model 1E: quantities are integer thousandths (quantityMilli) with a unit; one line-total rule
// (round half up of price x quantityMilli / 1000, integer math), used by sale lines and by profit.

test("the line-total rule rounds half up in whole pesewas", () => {
  assert.equal(lineTotalPesewas(333, 1500), 500, "333 x 1.5 = 499.5 rounds up to 500");
  assert.equal(lineTotalPesewas(1, 1000), 1);
  assert.equal(lineTotalPesewas(1000, 2500), 2500, `${screenMoney(1000)} a kg, 2.5 kg`);
  assert.equal(lineTotalPesewas(333, 1499), 499, "499.167 rounds down");
  assert.equal(lineTotalPesewas(1, 500), 1, "0.5 rounds up");
  assert.equal(lineTotalPesewas(1, 499), 0);
  assert.equal(lineTotalPesewas(250, 3000), 750, "a whole count is price x count");
  assert.equal(lineTotalPesewas(Number.MAX_SAFE_INTEGER, 1000), Number.MAX_SAFE_INTEGER, "no float on large numbers");
  assert.throws(() => lineTotalPesewas(Number.MAX_SAFE_INTEGER, 2000), RangeError);
  assert.throws(() => lineTotalPesewas(100, 1.5), TypeError);
  assert.throws(() => lineTotalPesewas(1.5, 1000), TypeError);
});

test("a sale line stores quantityMilli and unit, and its total follows the rule", () => {
  const [rice, bread] = normalizeSaleItems([
    saleLine({ productId: productIdFor(1), name: "Rice", quantityMilli: 1500, unit: "kg", unitPricePesewas: 333 }),
    saleLine({ productId: productIdFor(2), name: "Bread", quantity: 2, unitPricePesewas: 500 })
  ]);
  assert.equal(rice.quantityMilli, 1500);
  assert.equal(rice.unit, "kg");
  assert.equal(rice.total_amount, 500);
  assert.equal(Object.hasOwn(rice, "quantity"), false);
  assert.deepEqual([bread.quantityMilli, bread.unit, bread.total_amount], [2000, "piece", 1000]);
  assert.equal(totalSaleItemsPesewas([rice, bread]), 1500);
});

test("profit on a fractional quantity: the sale line less the cost, each by the same rule", () => {
  // 1.5 kg at GH₵3.33 (line GH₵5.00 after rounding), cost GH₵2.01 a kg (1.5 kg = 301.5, so 302).
  const line = saleLine({ productId: productIdFor(1), name: "Rice", quantityMilli: 1500, unit: "kg", unitPricePesewas: 333, cost: 201 }, { saved: true });
  const sale = { id: "s1", type: "sale", amountPesewas: line.total_amount, items_json: JSON.stringify([line]) };
  assert.deepEqual(getItemProfit([sale]), { profitPesewas: 500 - 302, countedLines: 1, totalLines: 1 });
});

test("saleItems and itemProfit agree: revenue less cost, line by line, is the profit", () => {
  const lines = normalizeSaleItems([
    saleLine({ productId: productIdFor(1), name: "Rice", quantityMilli: 2500, unit: "kg", unitPricePesewas: 1000, cost: 750 }),
    saleLine({ productId: productIdFor(2), name: "Oil", quantityMilli: 1333, unit: "litre", unitPricePesewas: 2999, cost: 2111 }),
    saleLine({ productId: productIdFor(3), name: "Bread", quantity: 3, unitPricePesewas: 500, cost: 300 })
  ]);
  const revenue = totalSaleItemsPesewas(lines);
  const cost = lines.reduce((sum, line) => sum + lineTotalPesewas(line.cost_at_sale_pesewas, line.quantityMilli), 0);
  const sale = { id: "s1", type: "sale", amountPesewas: revenue, items_json: JSON.stringify(lines) };
  assert.equal(getItemProfit([sale]).profitPesewas, revenue - cost);
});

test("formatQuantity: whole numbers read as before; a unit word only when it is not a piece", () => {
  assert.equal(formatQuantity(2000), "2");
  assert.equal(formatQuantity(1000, "piece"), "1");
  assert.equal(formatQuantity(2500, "kg"), "2.5 kg");
  assert.equal(formatQuantity(1250, "litre"), "1.25 litres");
  assert.equal(formatQuantity(1000, "bag"), "1 bag");
  assert.equal(formatQuantity(3000, "bottle"), "3 bottles");
  assert.equal(formatQuantity(3000, "other"), "3");
  assert.equal(formatQuantity(1005, "kg"), "1.005 kg");
  assert.equal(nameWithQuantity("Rice", 1000, "piece"), "Rice");
  assert.equal(nameWithQuantity("Rice", 2000, "piece"), "Rice × 2");
  assert.equal(nameWithQuantity("Rice", 1000, "bag"), "Rice × 1 bag");
  assert.equal(quantityMilliFromCount(3), 3000);
  assert.throws(() => quantityMilliFromCount(1.5), TypeError);
});

test("formatQuantity: a minus amount keeps its sign, also below one", () => {
  assert.equal(formatQuantity(-500, "kg"), "-0.5 kg");
  assert.equal(formatQuantity(-1, "litre"), "-0.001 litres");
  assert.equal(formatQuantity(-2500, "kg"), "-2.5 kg");
  assert.equal(formatQuantity(-3000), "-3");
  assert.equal(formatQuantity(0), "0");
});

test("a whole-number sale looks unchanged: the stepper shows 2, the receipt and 30 say × 2", async () => {
  const cart = [saleLine({ productId: productIdFor(1), name: "Bread", quantity: 2, unitPricePesewas: 500 })];
  const { default: SellWithItems } = await loadJsx("src/pos/SellWithItems.jsx");
  setLiveQuery(() => ({ products: [], error: "" }));
  const updates = [];
  let tree;
  try {
    tree = render({ type: SellWithItems, props: { params: { saleItems: cart }, onBack() {}, onNavigate() {}, onUpdateParams: (next) => updates.push(next) } }).tree;
  } finally {
    setLiveQuery(null);
  }
  const byLabel = (label) => [...walk(tree)].find((node) => node.type === "button" && node.props?.["aria-label"] === label);
  assert.equal(textOf(byLabel("Quantity Bread")), "2", "never 2000");
  byLabel("More Bread").props.onClick();
  assert.deepEqual(updates.at(-1).saleItems.map((line) => [line.quantityMilli, line.total_amount]), [[3000, 1500]], "More adds one whole unit");
  byLabel("Less Bread").props.onClick();
  assert.deepEqual(updates.at(-1).saleItems.map((line) => line.quantityMilli), [1000]);

  const saved = saleLine({ productId: productIdFor(1), name: "Bread", quantity: 2, unitPricePesewas: 500 }, { saved: true });
  const transaction = { id: "t1", type: "sale", amountPesewas: 1000, total_amount: 1000, payment_method: "cash", cashReceivedPesewas: 1000, momoReceivedPesewas: 0, items_json: JSON.stringify([saved]), createdAt: Date.now() };
  assert.match(buildSaleReceiptMessage(transaction, "Shop"), /Bread × 2: GH₵10\.00/);
  const { default: SaleRecorded } = await loadJsx("src/pos/SaleRecorded.jsx");
  const text = textOf(render({ type: SaleRecorded, props: { transaction, shopName: "Shop", onDone() {}, onNewSale() {} } }).tree);
  assert.match(text, /Bread × 2(?<!GH)₵10\.00/);
  assert.doesNotMatch(text, /2000/);
});
