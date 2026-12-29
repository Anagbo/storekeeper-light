import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { POS_LINKS, POS_ROUTES, backRoute, createRouteState, pushRoute, replaceRoute, combinedSaleOn20 } from "../src/pos/routes.js";
import { posText } from "../src/pos/i18n.js";
import { builtRoutes } from "./helpers/builtRoutes.js";
import { productIdFor, saleLine } from "./helpers/builders.js";
import { screenMoney } from "./helpers/money.js";

test("every declared route is reachable from Home or first-run setup", () => {
  const knownRoutes = new Set(Object.values(POS_ROUTES));
  assert.equal(knownRoutes.size, Object.keys(POS_ROUTES).length);

  for (const link of POS_LINKS) {
    assert.ok(knownRoutes.has(link.from), `unknown source route: ${link.from}`);
    assert.ok(knownRoutes.has(link.to), `unknown destination route: ${link.to}`);
  }

  const reachable = new Set(["Home", "HowDoYouWantToSell"]);
  const queue = [...reachable];
  while (queue.length) {
    const current = queue.shift();
    for (const link of POS_LINKS) {
      if (link.from === current && !reachable.has(link.to)) {
        reachable.add(link.to);
        queue.push(link.to);
      }
    }
  }

  assert.deepEqual([...knownRoutes].filter((route) => !reachable.has(route)), []);
  // The screens PosApp really renders, read from its render chain (not a hand-written list).
  const implementedRoutes = builtRoutes();
  assert.deepEqual([...knownRoutes].filter((route) => !implementedRoutes.has(route)), [], "every route has a built screen");
  for (const route of knownRoutes) {
    if (!implementedRoutes.has(route)) assert.ok(posText(`planned.titles.${route}`));
  }
  assert.ok(POS_LINKS.some((link) => link.from === "CollectPayPart" && link.action === "split" && link.to === "SplitPayment"));
  assert.ok(POS_LINKS.some((link) => link.from === "SplitPayment" && link.action === "back" && link.to === "CollectPayPart"));
  assert.ok(POS_LINKS.some((link) => link.from === "SplitPayment" && link.action === "received" && link.to === "PaymentReceived"));
});

test("implemented setup, split payment and settings screens have complete copy", () => {
  const implementedKeys = [
    "setup.sellTitle", "setup.sellHint", "setup.byAmount", "setup.withItems",
    "setup.amountMode", "setup.amountModeHint", "setup.itemsMode",
    "setup.itemsModeHint", "setup.laterHint", "setup.continue",
    "setup.loadFailed",
    "setup.itemsTitle", "setup.itemsHint", "setup.skip",
    "setup.continueItems", "setup.finish", "setup.saveFailed",
    "setup.priceTitle", "setup.quantityTitle", "setup.quantityLess",
    "setup.quantityMore", "setup.addQuantity", "split.title", "split.saleTotal",
    "split.paidNow", "split.amountTooHigh", "split.remainingCredit",
    "split.done", "split.owe", "split.saveFailed",
    "settings.title", "settings.shopName",
    "settings.shopNameRequired", "settings.saveShopName",
    "settings.subscriptionTitle", "settings.subscriptionActive", "settings.subscriptionInactive",
    "settings.subscriptionExpires", "settings.manageSubscription", "settings.subscribe",
    "settings.subscriptionTrial",
    "settings.backup",
    "settings.saveFailed", "settings.shopDetailsSaved"
  ];
  for (const key of implementedKeys) assert.ok(posText(key), `missing string: ${key}`);
  assert.equal(posText("setup.priceTitle", { name: "Rice" }), "How much is Rice?");
  assert.equal(posText("split.remainingCredit", { amount: "12.00" }), "Still to pay: 12.00");
});

test("sale and collection split tender share the SplitPayment route", () => {
  assert.ok(POS_ROUTES.CollectPayPart);
  assert.ok(POS_ROUTES.SplitPayment);
  assert.equal(POS_ROUTES.PayPartByPart, undefined);
  assert.equal(POS_ROUTES.CollectPartByPart, undefined);
  // one_path_select_first (ITEM 27): a keypad sale reaches 16 through 55.
  assert.ok(POS_LINKS.some((link) => link.from === "Sell" && link.action === "next" && link.to === "ReviewAndPay"));
  assert.ok(POS_LINKS.some((link) => link.from === "ReviewAndPay" && link.action === "split" && link.to === "SplitPayment"));
  assert.ok(!POS_LINKS.some((link) => link.from === "Sell" && ["done", "momo", "split", "owe"].includes(link.action)), "15 has no payment row");
  assert.ok(POS_LINKS.some((link) => link.from === "SplitPayment" && link.action === "owe" && link.to === "WhoOwesYou"));
  assert.ok(POS_LINKS.some((link) => link.from === "SplitPayment" && link.action === "done" && link.to === "SaleRecorded"));
  assert.equal(posText("split.title"), "Split payment");
  assert.equal(posText("sell.split"), "Split payment");
  assert.equal(posText("collect.paymentSplit", { cash: "20.00", momo: "30.00" }), "Cash 20.00 | MoMo 30.00");
});

test("collection split MoMo handoff preserves the canonical split total", () => {
  const source = readFileSync(new URL("../src/pos/DebtCollection.jsx", import.meta.url), "utf8");
  assert.match(source, /onMoMo=\{\(parts, pendingMomoAmountPesewas, extra = \{\}\) => onNavigate\("MoMoChoice", \{\s*\.\.\.params,\s*splitTotalPesewas: totalPesewas,\s*splitParts: parts/s);
});

test("item management routes connect from the Menu drawer through save, delete and starter-list flows", () => {
  assert.ok(POS_LINKS.some((link) => link.via === "drawer" && link.to === "MyItems"));
  assert.ok(POS_LINKS.some((link) => link.from === "MyItems" && link.to === "NewItem"));
  assert.ok(POS_LINKS.some((link) => link.from === "MyItems" && link.to === "EditItem"));
  assert.ok(POS_LINKS.some((link) => link.from === "EditItem" && link.to === "DeleteItem"));
  assert.ok(POS_LINKS.some((link) => link.from === "MyItems" && link.to === "YourStarterList"));
});

test("itemized sales route from Sell into a selectable item cart", () => {
  assert.ok(POS_LINKS.some((link) => link.from === "Sell" && link.to === "SellWithItems"));
  assert.ok(POS_LINKS.some((link) => link.from === "SellWithItems" && link.to === "NewItem"));
  assert.ok(POS_LINKS.some((link) => link.from === "SellWithItems" && link.to === "ReviewAndPay"));
  assert.ok(POS_LINKS.some((link) => link.from === "ReviewAndPay" && link.action === "back" && link.to === "SellWithItems"));
  assert.ok(POS_LINKS.some((link) => link.from === "ReviewAndPay" && link.action === "split" && link.to === "SplitPayment"));
  assert.ok(POS_LINKS.some((link) => link.from === "ReviewAndPay" && link.action === "owe" && link.to === "WhoOwesYou"));
  assert.ok(POS_LINKS.some((link) => link.from === "ReviewAndPay" && link.action === "done" && link.to === "SaleRecorded"));
  assert.equal(posText("sellItems.title"), "Sell with items");
  // wide_v2 E: 39 is named Items everywhere (owner 23 Dec 2026).
  assert.equal(posText("stock.nothingCounted"), "You are not counting any items yet. Open an item in Items and turn on Count how many I have.");
  assert.equal(posText("review.title"), "Review and charge");
});

test("completed cash and MoMo sales open the implemented receipt screen", () => {
  // one_path_select_first (ITEM 27): every sale, keypad ones too, is saved on 55.
  assert.ok(POS_LINKS.some((link) => link.from === "ReviewAndPay" && link.action === "done" && link.to === "SaleRecorded"));
  assert.ok(POS_LINKS.some((link) => link.from === "SaleRecorded" && link.action === "done" && link.to === "Home"));
  assert.ok(POS_LINKS.some((link) => link.from === "SaleRecorded" && link.action === "newSale" && link.to === "Sell"));
  assert.equal(posText("saleRecorded.title"), "Sale recorded");
});

test("credit sale route links and screen copy are available", () => {
  const creditRoutes = new Set(["WhoOwesYou", "NewPerson", "WhenWillTheyPay", "ALittleAtATime", "CreditSaved"]);
  for (const route of creditRoutes) {
    assert.ok(Object.values(POS_ROUTES).includes(route));
    assert.ok(posText(`planned.titles.${route}`));
  }
  assert.ok(POS_LINKS.some((link) => link.from === "ReviewAndPay" && link.to === "WhoOwesYou"), "a keypad sale reaches 17 through 55 (ITEM 27)");
  assert.ok(POS_LINKS.some((link) => link.from === "WhoOwesYou" && link.to === "WhenWillTheyPay"));
  assert.ok(POS_LINKS.some((link) => link.from === "WhenWillTheyPay" && link.to === "ALittleAtATime"));
  assert.equal(posText("credit.whoOwes"), "Who owes you?");
  assert.equal(posText("credit.savePlan"), "Save plan");
  assert.equal(posText("credit.done"), "Done");
  assert.equal(posText("credit.firstPaymentMethod"), "How is it paid?");
  assert.equal(posText("credit.method.both"), "Both");
  assert.equal(posText("credit.method.owe"), "Owe");
  // The amount is passed already formatted (formatGhs); the string no longer hard-codes the symbol.
  assert.equal(posText("credit.splitCashTooHigh", { amount: `${screenMoney(5000)}` }), `Cash must be less than ${screenMoney(5000)}.`);
});

test("credit saved (31) has no reminder or contact editor and reads the saved number for the receipt", () => {
  const source = readFileSync(new URL("../src/pos/CreditScreens.jsx", import.meta.url), "utf8");
  // Wiring "No reminder button on 31" (14 Nov 2026).
  assert.doesNotMatch(source, /generateWhatsAppLink|CustomerContactEditor|credit\.whatsapp|openContactEditor/);
  // The payment taken today (saved_credit_layout, 25 Nov 2026: one "Paid today" row instead of the old
  // "Payment received today" and "Total received" lines) is checked on the rendered 31 in the next test.
  assert.match(source, /<SavedCreditReceiptActions/);
  assert.match(readFileSync(new URL("../src/pos/SavedCreditReceiptActions.jsx", import.meta.url), "utf8"), /<SendReceiptButton/);
  assert.match(source, /useLiveQuery\(async \(\) =>/);
  assert.match(source, /db\.customers\.get\(customerId\)/);
});

test("screen 19 split payment keeps split as the selected payment method", () => {
  const source = readFileSync(new URL("../src/pos/CreditScreens.jsx", import.meta.url), "utf8");
  assert.match(source, /onNavigate\("SplitPayment", \{\s*\.\.\.params,\s*paymentMethod: "split",\s*installmentSplit: true/s);
  assert.match(source, /const initialPaymentParts = paymentAlreadyMadeToday[\s\S]*?carriedPaymentParts[\s\S]*?startToday && paymentMethod === "split"[\s\S]*?\.\.\.splitParts/);
});

test("screen 19 locks Today and preserves Cash, MoMo and Owe from a Sell split", () => {
  const source = readFileSync(new URL("../src/pos/CreditScreens.jsx", import.meta.url), "utf8");
  const saleSplitSource = readFileSync(new URL("../src/pos/SaleSplitPayment.jsx", import.meta.url), "utf8");

  assert.match(source, /paymentAlreadyMadeToday/);
  assert.match(source, /getPaidPaymentPesewas\(carriedPaymentParts\)/);
  assert.match(source, /disabled=\{paymentAlreadyMadeToday \|\| alreadyPaidPesewas > 0\}/);
  assert.match(source, /paymentAlreadyMadeToday\s*\n\s*\? carriedPaymentParts/);
  assert.match(source, /startToday && !paymentAlreadyMadeToday/);
  assert.match(saleSplitSource, /paymentAlreadyMadeToday: getPaidPaymentPesewas\(parts\) > 0/);
  assert.match(saleSplitSource, /initialPaymentPesewas: getPaidPaymentPesewas\(parts\)/);
});

// 31 after a credit sale: a payment taken today is one "Paid today" row (− GH₵X) between This sale and
// Now owes; with nothing paid there is no such row.
test("credit saved (31) shows the payment taken today as the Paid today row, and none when nothing was paid", async () => {
  const { loadJsx, render, setLiveQuery, textOf, walk } = await import("./helpers/renderJsx.js");
  globalThis.HTMLElement ??= class {};
  const { default: CreditScreens } = await loadJsx("src/pos/CreditScreens.jsx");
  setLiveQuery(() => null);
  try {
    const rows = (paid) => {
      const creditResult = { customerId: "c1", customerName: "Ama", phone: "", debtId: "d1", amountPesewas: 8000, addedDebtPesewas: 8000, previousDebtPesewas: 0, totalDebtPesewas: 8000 - paid, initialPaymentPesewas: paid, initialPaymentParts: paid ? [{ paymentMethod: "cash", amountPesewas: paid }] : [], debtAfter: { isInstallmentPlan: false }, saleTransaction: { createdAt: Date.now(), payment_method: "credit" } };
      const view = render({ type: CreditScreens, props: { route: "CreditSaved", params: { creditResult, customer: { id: "c1", name: "Ama" } }, onHome() {}, onNavigate() {}, shopName: "Shop" } });
      return [...walk(view.tree)].filter((node) => node.props?.["data-event-detail"] !== undefined).map((node) => [node.props["data-event-detail"], textOf(node)]);
    };
    assert.deepEqual(rows(3000), [["before", `Before${screenMoney(0)}`], ["added", `This sale${screenMoney(8000)}`], ["paid-today", `Paid today · Cash− ${screenMoney(3000)}`], ["now-owes", `Now owes${screenMoney(5000)}`]]);
    assert.deepEqual(rows(0).map(([name]) => name), ["before", "added", "now-owes"], "nothing paid: no Paid today row");
  } finally {
    setLiveQuery(null);
  }
});

// 19 first payment: with a payment already taken today (the cash part of a Sell split), Today is disabled,
// Next cycle is chosen and "Already paid GH₵X today" explains why; with none, Today can be chosen. Both
// chips only change the choice on 19 and never navigate.
test("screen 19 Today and Next cycle controls only toggle local payment state", async () => {
  const { loadJsx, render, setLiveQuery, textOf, walk } = await import("./helpers/renderJsx.js");
  globalThis.HTMLElement ??= class {};
  const { default: CreditScreens } = await loadJsx("src/pos/CreditScreens.jsx");
  setLiveQuery(() => null);
  const tap = (view, node) => { node.props.onClick({ preventDefault() {}, stopPropagation() {} }); view.rerender(); };
  const chips = (view) => {
    const buttons = [...walk(view.tree)].filter((node) => node.type === "button");
    return { today: buttons.find((node) => textOf(node).trim() === "Today"), next: buttons.find((node) => /^Next cycle/.test(textOf(node).trim())) };
  };
  try {
    const customer = { id: "c1", name: "Ama", totalDebtPesewas: 0 };
    const went = [];
    const paid = render({ type: CreditScreens, props: { route: "ALittleAtATime", params: { amountPesewas: 8000, customer, flow: "split", paymentAlreadyMadeToday: true, initialPaymentPesewas: 3000, splitParts: [{ paymentMethod: "cash", amountPesewas: 3000 }] }, onNavigate: (...a) => went.push(a), onUpdateParams() {}, onBack() {} } });
    let c = chips(paid);
    assert.equal(c.today.props.disabled, true, "paid today: Today is disabled");
    assert.equal(c.today.props["aria-disabled"], true);
    assert.equal(c.today.props["aria-pressed"], false);
    assert.equal(c.next.props["aria-pressed"], true, "paid today: Next cycle is the first payment");
    assert.match(textOf(paid.tree), /Already paid (?<!GH)₵30\.00 today/);
    tap(paid, c.today);
    c = chips(paid);
    assert.equal(c.today.props["aria-pressed"], false, "a tap on the disabled Today changes nothing");
    assert.equal(c.next.props["aria-pressed"], true);

    const none = render({ type: CreditScreens, props: { route: "ALittleAtATime", params: { amountPesewas: 8000, customer }, onNavigate: (...a) => went.push(a), onUpdateParams() {}, onBack() {} } });
    c = chips(none);
    assert.notEqual(c.today.props.disabled, true, "nothing paid: Today can be chosen");
    assert.doesNotMatch(textOf(none.tree), /Already paid/);
    tap(none, c.today);
    c = chips(none);
    assert.deepEqual([c.today.props["aria-pressed"], c.next.props["aria-pressed"]], [true, false], "Today chosen");
    tap(none, c.next);
    c = chips(none);
    assert.deepEqual([c.today.props["aria-pressed"], c.next.props["aria-pressed"]], [false, true], "Next cycle chosen again");
    assert.deepEqual(went, [], "the chips never navigate");
  } finally {
    setLiveQuery(null);
  }
});

test("MoMo screens 56 and 57 match the prototype layout contract", () => {
  const source = readFileSync(new URL("../src/pos/MoMoRequestScreens.jsx", import.meta.url), "utf8");
  const paymentSource = source.slice(source.indexOf("export function MoMoPayment"), source.indexOf("export function MoMoWaiting"));
  const waitingSource = source.slice(source.indexOf("export function MoMoWaiting"), source.indexOf("export function MoMoCode"));

  assert.match(paymentSource, /Customer pays/);
  assert.match(paymentSource, /You receive/);
  assert.match(paymentSource, /Customer’s network/);
  assert.match(paymentSource, /aria-label=\{`Network \$\{item\}`\}/);
  assert.match(paymentSource, /Customer’s MoMo number/);
  assert.match(paymentSource, /Customer already paid me directly/);
  assert.match(paymentSource, /<Smartphone size=\{24\} aria-hidden="true" \/>Send request/);
  assert.match(waitingSource, /Clock3/);
  assert.match(waitingSource, /We sent a request to/);
  assert.match(waitingSource, /Expires in/);
  assert.match(waitingSource, /Resend request/);
  assert.match(waitingSource, /Cancel request/);
  assert.doesNotMatch(waitingSource, /Demo: approved|Demo: declined/);
});

test("route state preserves parameters on push and returns to them on back", () => {
  const initial = createRouteState(POS_ROUTES.Home);
  const withDebtor = pushRoute(initial, POS_ROUTES.DebtorDetail, { customerName: "A customer" });
  const withCollection = pushRoute(withDebtor, POS_ROUTES.CollectPayment, { debtId: "debt-1" });

  assert.equal(backRoute(withCollection).current, POS_ROUTES.DebtorDetail);
  assert.deepEqual(backRoute(withCollection).params, { customerName: "A customer" });
  assert.deepEqual(backRoute(withCollection).history, [{ current: "Home", params: {} }]);
  assert.equal(replaceRoute(withDebtor, POS_ROUTES.Home).history.length, 1);
});

test("debtor details return to the originating screen instead of resetting to Home", () => {
  const source = readFileSync(new URL("../src/pos/PosApp.jsx", import.meta.url), "utf8");
  const detailBlock = source.match(/route === POS_ROUTES\.DebtorDetail \? \(([\s\S]*?)\) : route === POS_ROUTES\.PeopleWhoOweYou/);
  assert.ok(detailBlock, "DebtorDetail route block should exist");
  assert.match(detailBlock[1], /onBack=\{navigateBack\}/);
  assert.doesNotMatch(detailBlock[1], /switchTab\(POS_ROUTES\.Home\)/);
});

test("Home and My money summary labels resolve", () => {
  assert.equal(posText("home.cashLeftToday"), "Money left today"); // 22 headings (owner, Batch 14)
  assert.equal(posText("home.moneyIn"), "Money in");
  assert.equal(posText("home.moneySpent"), "Spent");
  assert.equal(posText("money.back"), "Back");
  assert.equal(posText("money.moneyIn"), "Money in");
  assert.equal(posText("money.moneySpent"), "Money spent");
  assert.equal(posText("money.moneyLeft", { period: "this week" }), "Money left this week"); // 33 heading (brief 3.11)
  assert.equal(posText("money.estimatedProfit"), "Estimated profit");
  assert.equal(posText("transactions.title"), "Today’s transactions");
  assert.equal(posText("transactions.filter.credit"), "Credit");
  assert.equal(posText("collect.creditTaken"), "Added to debt");
  assert.equal(posText("collect.creditAdded"), "Added to debt");
});

test("wide D9: 55 opened on a wide window becomes 20, and Back never lands on an identical screen", () => {
  const sale = { amountPesewas: 500, saleItems: [saleLine({ productId: productIdFor(1) })] };
  const from20 = pushRoute(pushRoute(createRouteState(), POS_ROUTES.Sell), POS_ROUTES.SellWithItems, { kept: true });
  const on55 = pushRoute(from20, POS_ROUTES.ReviewAndPay, sale);
  const folded = combinedSaleOn20(on55);
  assert.equal(folded.current, POS_ROUTES.SellWithItems);
  assert.deepEqual(folded.params, { kept: true, ...sale });
  assert.equal(folded.history.at(-1).current, POS_ROUTES.Sell);
  // 55 reached from somewhere else is replaced in place; other routes are untouched.
  const alone = combinedSaleOn20(pushRoute(createRouteState(), POS_ROUTES.ReviewAndPay, sale));
  assert.equal(alone.current, POS_ROUTES.SellWithItems);
  assert.equal(alone.history.length, 1);
  assert.equal(combinedSaleOn20(from20), from20);
});
