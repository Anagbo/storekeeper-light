import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { findBack, screenHeader } from "./helpers/screenHeader.js";

globalThis.HTMLElement ??= class {};
setLiveQuery(() => null);

// rules_global.screen_hierarchy, roll-out batch 8: the saved and result screens draw the shared header with today's
// words and no Back (as before); the error card and the two Home notices use the shared card title. Centring is
// checked in Edge (screenHeaderBatch8Edge).
const SALE = { id: "sale-1", amountPesewas: 800, payment_method: "cash", cashReceivedPesewas: 800, momoReceivedPesewas: 0, createdAt: Date.now(), items_json: "[]" };
const PAYMENT = {
  collectionId: "col-1", debtId: "d1", customerId: "c1", customerName: "Ama", phone: "", amountPesewas: 3000,
  remainingPesewas: 0, createdAt: Date.now(), undoExpiresAt: Date.now() - 1000,
  parts: [{ paymentMethod: "cash", amountPesewas: 3000 }], debtAfter: { isInstallmentPlan: false }
};
const noop = () => {};
const callbacks = { onBack: noop, onHome: noop, onDone: noop, onNewSale: noop, onNavigate: noop, onSaveCustomerContact: noop, shopName: "Shop" };

const SCREENS = [
  ["SaleRecorded", "default", { transaction: SALE }, "Sale recorded"],
  // A record the receipt cannot be built from: the plain saved screen.
  ["SaleRecorded", "default", { transaction: { ...SALE, createdAt: undefined } }, "Sale saved."],
  ["CreditScreens", "default", { route: "CreditSaved", params: { customer: { id: "c1", name: "Ama" }, creditResult: { customerName: "Ama", totalDebtPesewas: 800 } } }, "Saved as credit"],
  ["ManualDebtScreens", "ManualDebtSaved", { params: { customer: { id: "c1", name: "Ama" }, amountPesewas: 800 } }, "Saved as credit"],
  ["DebtCollection", "PaymentReceived", { params: PAYMENT }, "Payment received"]
];

for (const [file, name, props, title] of SCREENS) {
  test(`${file} ${name}: the shared header "${title}", no Back`, async () => {
    const screens = await loadJsx(`src/pos/${file}.jsx`);
    const warn = console.warn;
    console.warn = noop;
    try {
      const header = screenHeader(render({ type: screens[name], props: { ...callbacks, ...props } }).tree);
      assert.equal(header.title, title);
      assert.equal(header.back, undefined, "no Back on a result screen");
    } finally {
      console.warn = warn;
    }
  });
}

const cardTitle = (tree) => [...walk(tree)].find((node) => typeof node.type === "string" && node.props?.["data-card-title"] !== undefined);

for (const [file, props, words] of [
  ["StockNotice", { attention: { low: 1, none: 0, total: 1, rows: [{ id: "coffee", name: "Coffee", trackStock: true, unit: "piece", onHandMilli: 1000, lowStockAtMilli: 3000 }] }, onNavigate: noop }, "Needs attention"],
  ["ConnectNotice", { onNavigate: noop }, "Your shop is only on this phone."]
]) {
  test(`${file}: "${words}" is the shared card title, the notice's own name`, async () => {
    const { default: Notice } = await loadJsx(`src/pos/${file}.jsx`);
    const view = render({ type: Notice, props });
    const title = cardTitle(view.tree);
    assert.equal(textOf(title), words);
    assert.equal(title.type, "h2");
    assert.ok([...walk(view.tree)].some((node) => node.props?.["aria-labelledby"] === title.props.id), "the section is named by it");
  });
}

test("the screen error card: its message is the shared card title, an h1, and it has no Back button", async () => {
  const { default: PosErrorBoundary } = await loadJsx("src/pos/PosErrorBoundary.jsx");
  const boundary = new PosErrorBoundary({ children: null, onBack: noop });
  boundary.state = PosErrorBoundary.getDerivedStateFromError(new Error("x"));
  const view = render(boundary.render());
  const title = cardTitle(view.tree);
  assert.equal(textOf(title), "This screen could not load.");
  assert.equal(title.type, "h1");
  assert.equal(findBack(view.tree), undefined);
});
