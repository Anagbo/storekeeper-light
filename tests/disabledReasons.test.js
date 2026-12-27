import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { productIdFor, saleLine } from "./helpers/builders.js";

// rules_global.disabled_control_reason (ITEM 46), point 5: every fixed control, disabled: its reason shows
// in the exact existing words, aria-describedby points at an element that exists, the control is still
// disabled; enabled: the reason is gone and the control no longer points at it.
// Static render (fast tier). The Collect and Edge cases are in disabledReasonsCollect.test.js.

const all = (tree) => [...walk(tree)].filter((node) => node.props);
const byId = (tree, id) => all(tree).find((node) => node.props.id === id);

async function sellWithItems(props) {
  const { default: SellWithItems } = await loadJsx("src/pos/SellWithItems.jsx");
  setLiveQuery(() => ({ products: [{ id: productIdFor(1), name: "Bread", defaultPricePesewas: 500, active: true }], error: "" }));
  try {
    return render({ type: SellWithItems, props: { onBack() {}, onNavigate() {}, onUpdateParams() {}, ...props } });
  } finally {
    setLiveQuery(null);
  }
}

async function split(props) {
  const { default: SplitPayment } = await loadJsx("src/pos/SplitPayment.jsx");
  return render({ type: SplitPayment, props: { totalPesewas: 500, totalLabel: "Sale total", doneLabel: "Done", onBack() {}, onDone() {}, initialParts: [], ...props } });
}

async function manualDebt(params) {
  const { ManualDebtAmount } = await loadJsx("src/pos/ManualDebtScreens.jsx");
  return render({ type: ManualDebtAmount, props: { params: { customer: { name: "Amoto" }, ...params }, onBack() {}, onNavigate() {}, onUpdateParams() {}, onSaveManualDebt: async () => ({}) } });
}

async function supplierScreen(name, props) {
  const screens = await loadJsx("src/pos/SupplierScreens.jsx");
  setLiveQuery(() => []);
  try {
    return render({ type: screens[name], props: { onBack() {}, onNavigate() {}, onUpdateParams() {}, onSave: async () => ({}), onSaveExpense: async () => ({}), ...props } });
  } finally {
    setLiveQuery(null);
  }
}

async function plan19(params) {
  const { default: CreditScreens } = await loadJsx("src/pos/CreditScreens.jsx");
  return render({ type: CreditScreens, props: {
    route: "ALittleAtATime",
    params: { amountPesewas: 800, customer: { name: "Kofi", nameLower: "kofi" }, ...params },
    onBack() {}, onNavigate() {}, onUpdateParams() {}, onReturnToSplit() {}, onSaveCredit() {}
  } });
}

const mainButton = (tree) => all(tree).find((node) => node.props["data-look"] === "main");

// One row per control: how to show it disabled, how to show it enabled, where its reason is.
const CASES = [
  {
    name: "20 Sell with items (phone): Next with an empty sale",
    off: () => sellWithItems({ params: { saleItems: [] } }),
    on: () => sellWithItems({ params: { saleItems: [saleLine({ productId: productIdFor(1), name: "Bread", unitPricePesewas: 500 })] } }),
    control: mainButton,
    reasonId: "items-next-why",
    words: "Add an item to continue.",
    // SUMMARY ABOVE NEXT: with a sale the line above Next is the summary, and it is Next's description.
    enabledDescribedBy: "items-sale-summary"
  },
  {
    // A salesperson with “Salespersons must add items” on: no switch, Next only once an item is in the sale.
    name: "20 Sell with items (salesperson, requireItems on): Next with an empty sale",
    off: () => sellWithItems({ itemsRequired: true, params: { saleItems: [] } }),
    on: () => sellWithItems({ itemsRequired: true, params: { saleItems: [saleLine({ productId: productIdFor(1), name: "Bread", unitPricePesewas: 500 })] } }),
    control: mainButton,
    reasonId: "items-next-why",
    words: "Add an item to continue.",
    enabledDescribedBy: "items-sale-summary"
  },
  {
    name: "Manual debt amount: Next with no amount",
    off: () => manualDebt({ debtAmountText: "", note: "Rice" }),
    on: () => manualDebt({ debtAmountText: "5", note: "Rice" }),
    control: mainButton,
    reasonId: "manual-debt-next-why",
    words: "Enter an amount"
  },
  {
    name: "Spent money: Save with no amount",
    off: () => supplierScreen("SpentMoney", { params: {} }),
    on: () => supplierScreen("SpentMoney", { params: { expenseAmount: "5" } }),
    control: mainButton,
    reasonId: "expense-save-why",
    words: "Enter an amount"
  },
  {
    name: "Stock on credit: Save with no stock total",
    off: () => supplierScreen("StockOnCredit", { params: {} }),
    on: () => supplierScreen("StockOnCredit", { params: { amountPesewas: 500 } }),
    control: mainButton,
    reasonId: "stock-credit-why",
    words: "Enter an amount"
  },
  {
    name: "16 Split payment: Done with the whole amount left to pay",
    off: () => split({ initialParts: [] }),
    on: () => split({ initialParts: [{ paymentMethod: "cash", amountPesewas: 500 }] }),
    control: mainButton,
    reasonId: "split-done-why",
    words: "Complete the split payment first."
  },
  {
    name: "16 Split payment: Done with part of the amount left to pay",
    off: () => split({ initialParts: [{ paymentMethod: "cash", amountPesewas: 200 }] }),
    on: () => split({ initialParts: [{ paymentMethod: "cash", amountPesewas: 500 }] }),
    control: mainButton,
    reasonId: "split-done-why",
    words: "Complete the split payment first."
  }
];

for (const row of CASES) {
  test(`${row.name}: the reason shows, is tied and goes when the control is enabled`, async () => {
    const off = await row.off();
    const control = row.control(off.tree);
    assert.ok(control, "the control is there");
    assert.equal(control.props.disabled, true, "disabled");
    const reason = byId(off.tree, row.reasonId);
    assert.ok(reason, "the reason element exists");
    assert.equal(textOf(reason), row.words);
    assert.equal(control.props["aria-describedby"], row.reasonId, "tied with aria-describedby");
    assert.notEqual(reason.props.hidden, true, "visible");

    const on = await row.on();
    const enabled = row.control(on.tree);
    assert.notEqual(enabled.props.disabled, true, "enabled");
    assert.equal(byId(on.tree, row.reasonId), undefined, "the reason is gone");
    assert.equal(enabled.props["aria-describedby"], row.enabledDescribedBy, "no pointer to a missing reason");
  });
}

// Wiring 53 OLD DEBTS ONLY, REASON REQUIRED and DISABLED NEXT LINE (25 Dec 2026): with the amount there and the
// reason missing the line says so; with both missing the amount line shows alone.
test("53: the line under Next and Change: the amount first, then Enter what it was for, never both", async () => {
  const dated = { id: "c1", name: "Kofi", debt: { id: "d1", amountPesewas: 4000, status: "unpaid", isInstallmentPlan: false, dueDate: "2027-01-05" } };
  for (const [params, words] of [
    [{ debtAmountText: "", note: "" }, "Enter an amount"],
    [{ debtAmountText: "5", note: "  " }, "Enter what it was for"],
    [{ debtAmountText: "5", note: "Rice" }, ""]
  ]) {
    const view = await manualDebt({ ...params, customer: dated });
    assert.equal(mainButton(view.tree).props.disabled, words !== "");
    for (const id of ["manual-debt-next-why", "manual-debt-change-why"]) {
      const lines = all(view.tree).filter((node) => node.props.id === id);
      assert.deepEqual(lines.map(textOf), words ? [words] : [], `${id}: "${words}"`);
    }
    assert.equal(mainButton(view.tree).props["aria-describedby"], words ? "manual-debt-next-why" : undefined);
  }
});

test("53: What for? is required: Next is off until it holds a letter; no \"(optional)\" is left", async () => {
  const field = (view) => all(view.tree).find((node) => node.type === "input" && node.props.placeholder === "What for?");
  const type = (view, value) => { field(view).props.onChange({ target: { value } }); view.rerender(); };
  // A new person, and one with a debt that has a due date (Next saves at once there).
  for (const customer of [{ name: "Amoto" }, { id: "c1", name: "Kofi", debt: { id: "d1", amountPesewas: 4000, status: "unpaid", isInstallmentPlan: false, dueDate: "2027-01-05" } }]) {
    const view = await manualDebt({ debtAmountText: "5", customer });
    assert.ok(field(view), "the label is What for?");
    assert.doesNotMatch(textOf(view.tree), /optional/);
    for (const [value, disabled] of [["", true], ["   ", true], ["Rice", false], ["", true]]) {
      type(view, value);
      assert.equal(mainButton(view.tree).props.disabled, disabled, `${customer.name}: "${value}"`);
      assert.equal(mainButton(view.tree).props["aria-describedby"], disabled ? "manual-debt-next-why" : undefined);
    }
  }
});

test("16 Split payment: no reason while it saves (busy shows its own label)", async () => {
  const view = await split({ busy: true, initialParts: [] });
  assert.equal(byId(view.tree, "split-done-why"), undefined);
});

test("19: Amount paid today, off while split parts exist, says how much is already paid", async () => {
  const parts = [{ paymentMethod: "cash", amountPesewas: 300 }];
  const view = await plan19({ startToday: true, splitParts: parts, splitTotalPesewas: 800 });
  // The field is the shared MoneyField: its props reach the input as they are.
  const field = all(view.tree).find((node) => node.props.disabled === true && String(node.props["aria-describedby"] ?? "").includes("today-payment-limit"));
  assert.ok(field, "the amount field is disabled");
  const ids = String(field.props["aria-describedby"] ?? "").split(" ");
  assert.ok(ids.includes("today-payment-limit"), "tied to the line under it");
  const reason = byId(view.tree, "today-payment-limit");
  assert.ok(reason, "the line exists");
  assert.match(textOf(reason), /^Already paid .*3\.00 today$/);
  assert.equal(textOf(reason).includes("Paid today"), false, "no bare label any more");
});
