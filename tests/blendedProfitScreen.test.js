import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { screenMoney } from "./helpers/money.js";
import { findButton, textOf, walk } from "./helpers/renderJsx.js";
import { saleLine } from "./helpers/builders.js";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";

// rules_global.blended_profit on one shop's My money (33), the real app on a fresh shop: N 0 gives one
// card (cash-based); N at least 1 gives both cards; the Estimated profit is blended when the counted lines
// cover at least half of the sales money, and cash-based (sum line, four-week average) below that.

let m;
let shopId;
let app;
let sugar;
let bread;
beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  await m.preferences.saveHideAmounts(false);
  sugar = await m.products.createProduct({ name: "Sugar", price: "50", cost: "40" });
  bread = await m.products.createProduct({ name: "Bread", price: "30", cost: "20" });
  // Today: stock bought ₵50.00 and transport ₵10.00 (other costs).
  await m.suppliers.recordExpense({ amountPesewas: 5000, paidAmountPesewas: 5000, category: "stock", paidWith: "cash" });
  await m.suppliers.recordExpense({ amountPesewas: 1000, paidAmountPesewas: 1000, category: "transport", paidWith: "cash" });
});
afterEach(() => {
  app?.restoreConsole();
  app = null;
});

const line = (item, price, cost) => saleLine({ productId: item.id, name: item.name, quantity: 1, unitPricePesewas: price, cost }, { saved: true });
let n = 0;
async function addSale(amountPesewas, lines = []) {
  n += 1;
  const now = Date.now();
  await m.db.transactions.put({
    id: crypto.randomUUID(), type: "sale", paymentType: "cash", amountPesewas, total_amount: amountPesewas,
    ...(lines.length ? { items_json: JSON.stringify(lines) } : {}), createdAt: now - n, updatedAt: now
  });
}
// Two counted lines: Sugar ₵50.00 (cost ₵40.00) and Bread ₵30.00 (cost ₵20.00): Sc ₵80.00, Pc ₵20.00.
const countedBasket = () => addSale(8000, [line(sugar, 5000, 4000), line(bread, 3000, 2000)]);

const cards = () => [...walk(app.view.tree)].filter((node) => node.props?.["data-card"] === "profit");
const estimatedCard = () => cards().find((node) => node.props["data-profit-view"] === "estimated");
const itemsCard = () => cards().find((node) => node.props["data-profit-view"] === "items");

async function openMyMoney(width) {
  app = await openAs(m, shopId, "owner", { width });
  await goTo(app, "MyMoney");
  assert.equal(app.route, "MyMoney");
}
async function chooseWeek() {
  reloadQueries();
  findButton(app.view.tree, "This week").props.onClick();
  await app.settle();
}

for (const width of [undefined, 1280]) {
  const where = width ? "wide" : "phone";

  test(`${where}: N 0 shows one card, Estimated profit cash-based with its sum line`, async () => {
    await addSale(10000);
    await openMyMoney(width);
    assert.equal(cards().length, 1);
    assert.equal(itemsCard(), undefined);
    const text = textOf(estimatedCard());
    assert.equal(estimatedCard().props["data-profit-method"], "cash");
    // 100.00 − 50.00 − 10.00
    assert.ok(text.startsWith(`Estimated profit${screenMoney(4000)}`), text);
    assert.match(text, /Sales .* − stock .* − other costs/);
  });

  test(`${where}: N 2 with coverage above one half shows both cards; Estimated profit blended, no sum line, no average`, async () => {
    await countedBasket();
    await addSale(2000);
    await openMyMoney(width);
    assert.equal(cards().length, 2);
    assert.match(textOf(itemsCard()), /^Profit from items \(counted\)/);
    // S 100.00, Sc 80.00, Pc 20.00: 20.00 × 100 / 80 = 25.00, less other costs 10.00 = 15.00.
    assert.equal(estimatedCard().props["data-profit-method"], "blended");
    assert.equal(textOf(estimatedCard()), `Estimated profit${screenMoney(1500)}`);
    await chooseWeek();
    assert.equal(textOf(estimatedCard()), `Estimated profit${screenMoney(1500)}`, "This week: still no sum line and no average");
  });

  test(`${where}: N 2 with coverage below one half shows both cards; Estimated profit cash-based, the four-week average only then`, async () => {
    await countedBasket();
    await addSale(10000);
    // An old record, so the four-week average has its four weeks.
    await m.db.transactions.put({ id: crypto.randomUUID(), type: "sale", paymentType: "cash", amountPesewas: 100, createdAt: Date.now() - 60 * 86400000, updatedAt: Date.now() });
    await openMyMoney(width);
    assert.equal(cards().length, 2);
    // S 180.00, Sc 80.00 (below one half): 180.00 − 50.00 − 10.00.
    assert.equal(estimatedCard().props["data-profit-method"], "cash");
    assert.ok(textOf(estimatedCard()).startsWith(`Estimated profit${screenMoney(12000)}Sales `));
    assert.doesNotMatch(textOf(estimatedCard()), /Average of last 4 weeks/, "not for Today");
    await chooseWeek();
    assert.match(textOf(estimatedCard()), /Average of last 4 weeks/);
  });

  test(`${where}: the Settings switch off shows no profit card at all`, async () => {
    await countedBasket();
    await m.preferences.setPreference("showEstimatedProfit", false);
    await openMyMoney(width);
    assert.equal(cards().length, 0);
    assert.doesNotMatch(app.text(), /Estimated profit|Profit from items/);
  });

  test(`${where}: a salesperson never reaches My money`, async () => {
    await countedBasket();
    app = await openAs(m, shopId, "salesperson", { width });
    await goTo(app, "MyMoney");
    assert.notEqual(app.route, "MyMoney");
    assert.doesNotMatch(app.text(), /Estimated profit|Profit from items/);
  });
}
