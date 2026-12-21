import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { screenHeader } from "./helpers/screenHeader.js";
import { posText } from "../src/pos/i18n.js";

// rules_global.back_button.bottom_rule (14 Dec 2026), phase 1, phone: Back is not in the title row; it is the
// first button of the shared bottom row (PosBottomRow), left of the main button, and calls the screen's own
// Back handler. 18 and 62 moved too after the owner chose shorter words (14 Dec 2026): Save’s second line
// “Owes {amount}” on 18 and “Received” on 62. The wide layouts (Back in the header) are checked in the
// browser (backBottomRowEdge.test.js).

const nodes = (tree) => [...walk(tree)];
const isBack = (node) => node.type === "button" && node.props["aria-label"] === "Back";

function check(tree, main, screen) {
  const all = nodes(tree);
  const title = all.find((node) => node.type === "h1");
  assert.ok(title, `${screen}: a title`);
  assert.ok(!nodes(title).some(isBack) && !all.filter((node) => node.type === "div" && nodes(node).includes(title)).some((row) => row.props.className?.includes("items-center") && nodes(row).some(isBack)), `${screen}: Back is not in the title row`);
  const backs = all.filter(isBack);
  assert.equal(backs.length, 1, `${screen}: one Back`);
  const row = all.find((node) => node.props?.["data-pos-bottom-row"] === "");
  assert.ok(row, `${screen}: the shared bottom row`);
  const buttons = nodes(row).filter((node) => node.type === "button");
  assert.equal(buttons.length, 2, `${screen}: Back and the main button`);
  assert.ok(isBack(buttons[0]), `${screen}: Back first (left, and first in focus order)`);
  assert.match(textOf(buttons[1]).trim(), main, `${screen}: then the main button`);
  assert.equal(buttons[1].props["data-look"], "main", `${screen}: the main look`);
  return buttons[0];
}

test("55 Review and pay (phone): Back in the bottom row beside Done; disabled with it while saving", async () => {
  const { default: ReviewAndPay } = await loadJsx("src/pos/ReviewAndPay.jsx");
  let backs = 0;
  const view = render({ type: ReviewAndPay, props: { params: { amountPesewas: 500, saleItems: [] }, onBack: () => { backs += 1; }, onNavigate() {}, onUpdateParams() {}, onSaveSale: async () => ({}) } });
  flushEffects(view);
  const back = check(view.tree, /^Done$/, "55");
  // The page's title is the shared header (screen_hierarchy); the app never draws this page on wide.
  assert.equal(screenHeader(view.tree).title, "Review and charge");
  back.props.onClick();
  assert.equal(backs, 1, "the same Back handler");
});

test("16 Split payment (phone): Back in the bottom row beside the disabled Done, which keeps aria-disabled", async () => {
  const { default: SplitPayment } = await loadJsx("src/pos/SplitPayment.jsx");
  let backs = 0;
  const view = render({ type: SplitPayment, props: { totalPesewas: 500, totalLabel: "Sale total", doneLabel: "Done", onBack: () => { backs += 1; }, onDone() {}, initialParts: [] } });
  check(view.tree, /^Done$/, "16");
  const done = nodes(view.tree).find((node) => node.props?.["data-look"] === "main");
  assert.equal(done.props.disabled, true);
  assert.equal(done.props["aria-disabled"], "true");
  nodes(view.tree).find(isBack).props.onClick();
  assert.equal(backs, 1, "the same Back handler");
});

test("New person (phone): Back in the bottom row beside Next, inside the form (Next still submits)", async () => {
  const { default: CreditScreens } = await loadJsx("src/pos/CreditScreens.jsx");
  let backs = 0;
  const view = render({ type: CreditScreens, props: { route: "NewPerson", params: { manualDebt: true }, onBack: () => { backs += 1; }, onNavigate() {}, onUpdateParams() {} } });
  check(view.tree, /^Next$/, "New person");
  const form = nodes(view.tree).find((node) => node.type === "form");
  const next = nodes(form).find((node) => node.props?.["data-look"] === "main");
  assert.equal(next.props.type, "submit", "Next is still the form's submit");
  nodes(view.tree).find(isBack).props.onClick();
  assert.equal(backs, 1, "the same Back handler");
});

test("Manual debt amount (phone): Back in the bottom row beside Next", async () => {
  const { ManualDebtAmount } = await loadJsx("src/pos/ManualDebtScreens.jsx");
  let backs = 0;
  const view = render({ type: ManualDebtAmount, props: { params: { customer: { name: "Amoto" } }, onBack: () => { backs += 1; }, onNavigate() {}, onUpdateParams() {}, onSaveManualDebt: async () => ({}) } });
  check(view.tree, /^Next$/, "Manual debt");
  nodes(view.tree).find(isBack).props.onClick();
  assert.equal(backs, 1, "the same Back handler");
});

test("18 When will they pay? (phone): Back in the bottom row beside Save, whose second line is “Owes {amount}”; the screen reader name keeps the name", async () => {
  const { default: CreditScreens } = await loadJsx("src/pos/CreditScreens.jsx");
  const { formatGhs } = await import("../src/lib/money.js");
  let backs = 0;
  const view = render({ type: CreditScreens, props: { route: "WhenWillTheyPay", params: { customer: { name: "Amoto", totalDebtPesewas: 2700 }, amountPesewas: 500 }, onBack: () => { backs += 1; }, onNavigate() {}, onUpdateParams() {} } });
  check(view.tree, /^SaveOwes /, "18");
  const save = nodes(view.tree).find((node) => node.props?.["data-save-18"] === "");
  const line2 = nodes(save).find((node) => node.props?.["data-save-line"] === "2");
  assert.equal(textOf(line2), `Owes ${formatGhs(3200)}`, "line 2 without the name");
  assert.equal(save.props["aria-label"], `Save · Amoto owes ${formatGhs(3200)}`, "the screen reader name keeps the name");
  nodes(view.tree).find(isBack).props.onClick();
  assert.equal(backs, 1, "the same Back handler");
});

test("the old words are gone: no “Money received” anywhere in the code and no name in Save’s second line on 18", () => {
  const files = readdirSync(new URL("../src", import.meta.url), { recursive: true }).filter((file) => /\.(js|jsx)$/.test(file));
  for (const file of files) {
    assert.doesNotMatch(readFileSync(new URL(`../src/${file.replaceAll("\\", "/")}`, import.meta.url), "utf8"), /Money received/, `src/${file}`);
  }
  assert.equal(posText("credit.saveDetail", { name: "Amoto", amount: "GH₵1.00" }), "Owes GH₵1.00");
});

test("62 Customer sends (phone): the pinned footer is the bottom row, Back beside Received with the money icon; Received is off with no number", async () => {
  const { MoMoDirect } = await loadJsx("src/pos/MoMoScreens.jsx");
  let backs = 0;
  const view = render({ type: MoMoDirect, props: { params: { amountPesewas: 500 }, onBack: () => { backs += 1; }, onConfirm: async () => {}, onPick() {} } });
  const back = check(view.tree, /^Received$/, "62");
  const received = nodes(view.tree).find((node) => node.props?.["data-look"] === "main");
  assert.equal(received.props.disabled, true, "off until a number is loaded");
  assert.ok(nodes(received).some((node) => node.type?.displayName === "Banknote"), "the money (banknote) icon");
  back.props.onClick();
  assert.equal(backs, 1, "the same Back handler");
});
