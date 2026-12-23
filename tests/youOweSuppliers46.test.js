import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { localDateString } from "../src/utils/installments.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { screenMoney } from "./helpers/money.js";
import { weightRole } from "./helpers/weights.js";

// 46 "You owe suppliers": layout from the wiring rules for screen 46. Behaviour is unchanged.

const dayOffset = (days) => {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return localDateString(date);
};
const supplier = (over) => ({ id: over.name, phone: "", balancePesewas: 10000, nextDueDate: "", ...over });

async function mount(suppliers, props = {}) {
  const { YouOweSuppliers } = await loadJsx("src/pos/SupplierScreens.jsx");
  setLiveQuery(() => suppliers);
  const view = render({ type: YouOweSuppliers, props: { onBack() {}, onPay() {}, ...props } });
  // Five cards first (rules_global.list_limit): these cases look at every card, so Show more until all show.
  for (;;) {
    const more = [...walk(view.tree)].find((node) => node.type === "button" && node.props?.["data-show-more"] !== undefined);
    if (!more) return view;
    more.props.onClick();
    view.rerender();
  }
}
const all = (tree, match) => [...walk(tree)].filter((node) => node.props && match(node));
const cls = (node) => String(node.props.className ?? "");
const cardOf = (tree, name) => all(tree, (n) => n.type === "section" && n.props["data-supplier"] === name)[0];
// sweep_30b point 6 (23 Dec 2026): a status tag has a 1px line (was 2px).
const tagOf = (tree, name) => all(cardOf(tree, name), (n) => /rounded-lg border /.test(cls(n)))[0];

test("46 summary: count is plural and singular, total is amount-big, neutral soft tile (never amber)", async () => {
  const two = (await mount([supplier({ name: "Kofi Wholesale", balancePesewas: 20000 }), supplier({ name: "Madam Ama", balancePesewas: 8000 })])).tree;
  const text = textOf(two);
  assert.ok(text.includes("Total you owe"));
  assert.ok(text.includes("2 suppliers"));
  assert.ok(text.includes(`${screenMoney(28000)}`));
  const card = all(two, (n) => n.type === "section" && n.props["data-summary"] === "suppliers")[0];
  assert.ok(card, "summary card");
  assert.match(cls(card), /bg-light-tile/);
  assert.ok(!/amber/.test(cls(card)), "never amber");
  assert.ok(all(card, (n) => weightRole(cls(n)) === "amountBig" && textOf(n) === `${screenMoney(28000)}`).length > 0, "the total in the amount-big weight");
  const one = (await mount([supplier({ name: "Kofi Wholesale" })])).tree;
  assert.ok(textOf(one).includes("1 supplier"));
  assert.ok(!textOf(one).includes("1 suppliers"));
});

test("46 due tag wording and colour for every case", async () => {
  const tree = (await mount([
    supplier({ name: "Far", nextDueDate: dayOffset(10), dueStatus: "upcoming" }),
    supplier({ name: "Four", nextDueDate: dayOffset(4), dueStatus: "upcoming" }),
    supplier({ name: "Three", nextDueDate: dayOffset(3), dueStatus: "upcoming" }),
    supplier({ name: "One", nextDueDate: dayOffset(1), dueStatus: "upcoming" }),
    supplier({ name: "Today", nextDueDate: dayOffset(0), dueStatus: "today" }),
    supplier({ name: "Late", nextDueDate: dayOffset(-2), dueStatus: "late" }),
    supplier({ name: "LateOne", nextDueDate: dayOffset(-1), dueStatus: "late" }),
    supplier({ name: "Nodate", nextDueDate: "", dueStatus: "not_set" })
  ])).tree;
  const expectTag = (name, label, colour) => {
    const tag = tagOf(tree, name);
    assert.ok(tag, `${name}: tag`);
    assert.equal(textOf(tag), label, name);
    assert.match(cls(tag), colour, name);
  };
  expectTag("Far", "Due in 10 days", /bg-light-press/);
  expectTag("Four", "Due in 4 days", /bg-light-press/);
  expectTag("Three", "Due in 3 days", /bg-status-amber-100/);
  expectTag("One", "Due tomorrow", /bg-status-amber-100/);
  expectTag("Today", "Due today", /bg-status-amber-100/);
  expectTag("Late", "Late 2 days", /bg-status-red-100/);
  expectTag("LateOne", "Late 1 day", /bg-status-red-100/);
  assert.equal(tagOf(tree, "Nodate"), undefined, "no tag without a due date");
});

test("46 cards: Late first (most days late first), then soonest due, then no due date", async () => {
  const input = [
    supplier({ name: "Nodate" }),
    supplier({ name: "Soon", nextDueDate: dayOffset(3), dueStatus: "upcoming" }),
    supplier({ name: "LateOne", nextDueDate: dayOffset(-1), dueStatus: "late" }),
    supplier({ name: "Far", nextDueDate: dayOffset(10), dueStatus: "upcoming" }),
    supplier({ name: "LateFive", nextDueDate: dayOffset(-5), dueStatus: "late" })
  ];
  const text = textOf((await mount(input)).tree);
  const at = (name) => text.indexOf(name);
  assert.ok(at("LateFive") < at("LateOne") && at("LateOne") < at("Soon") && at("Soon") < at("Far") && at("Far") < at("Nodate"));
});

test("46 Call only with a valid number; never a disabled Call; Pay always; accessible names", async () => {
  const tree = (await mount([
    supplier({ name: "Kofi Wholesale", phone: "024 123 4567", nextDueDate: dayOffset(1), dueStatus: "upcoming" }),
    supplier({ name: "Madam Ama", phone: "" }),
    supplier({ name: "Bad Number", phone: "12" })
  ])).tree;
  const callNames = all(tree, (n) => n.type === "a" && /^Call /.test(n.props["aria-label"] ?? "")).map((n) => n.props["aria-label"]);
  assert.deepEqual(callNames, ["Call Kofi Wholesale"]);
  const call = all(tree, (n) => n.type === "a" && n.props["aria-label"] === "Call Kofi Wholesale")[0];
  assert.equal(call.props.href, "tel:0241234567");
  assert.equal(call.props["aria-disabled"], undefined);
  assert.ok(!/aria-disabled/.test(cls(call)));
  assert.match(cls(call), /h-\[52px\]/);
  assert.match(cls(call), /w-\[52px\]/);
  const payNames = all(tree, (n) => n.type === "button" && /^Pay /.test(n.props["aria-label"] ?? "")).map((n) => n.props["aria-label"]);
  assert.deepEqual(payNames, ["Pay Kofi Wholesale", "Pay Madam Ama", "Pay Bad Number"]);
  const pay = all(tree, (n) => n.type === "button" && n.props["aria-label"] === "Pay Kofi Wholesale")[0];
  assert.match(cls(pay), /(^|\s)bg-primary(\s|$)/);
  assert.match(cls(pay), /h-\[52px\]/);
  assert.ok(textOf(pay).includes("Pay"));
});

test("46 empty state: no summary card; the Stock arrived button the line names, and it is not there once someone is owed", async () => {
  const opened = [];
  const tree = (await mount([], { onNavigate: (route) => opened.push(route) })).tree;
  const buttons = all(tree, (n) => n.type === "button" && n.props["data-empty-stock-arrived"] !== undefined);
  assert.deepEqual(buttons.map((n) => [textOf(n), n.props["data-look"]]), [["Stock arrived", "other"]]);
  buttons[0].props.onClick();
  assert.deepEqual(opened, ["StockArrived"]);
  assert.equal(all((await mount([supplier({ name: "Kofi Wholesale" })])).tree, (n) => n.props["data-empty-stock-arrived"] !== undefined).length, 0);
  const lines = all(tree, (n) => n.props["data-empty-hint"] !== undefined);
  assert.deepEqual(lines.map((n) => [n.type, textOf(n)]), [["p", "No suppliers to pay yet. Tap Stock arrived when you get stock on credit."]]);
  assert.ok(!all(tree, (n) => typeof n.type === "function" && n.type.name === "PosCard").length, "plain text, no box");
  assert.ok(!textOf(tree).includes("Total you owe"));
  assert.equal(all(tree, (n) => n.props["data-summary"] === "suppliers").length, 0);
});

test("46 display name has a capital first letter; the stored name is untouched", async () => {
  const input = [supplier({ name: "kofi wholesale", phone: "0241234567" })];
  const tree = (await mount(input)).tree;
  assert.ok(textOf(tree).includes("Kofi Wholesale"));
  assert.equal(all(tree, (n) => n.props["aria-label"] === "Pay Kofi Wholesale").length, 1);
  assert.equal(input[0].name, "kofi wholesale");
});

test("46 long name and GH₵12,345.00 do not clip at 360px (class contract)", async () => {
  const longName = "Nana Akosua Frimpomaa-Boateng Wholesale Distributors and Sons";
  const tree = (await mount([supplier({ name: longName, balancePesewas: 1234500, phone: "0241234567" })])).tree;
  const card = cardOf(tree, longName);
  assert.ok(card);
  const nameNode = all(card, (n) => n.props["data-party-name"] !== undefined)[0];
  assert.match(cls(nameNode), /min-w-0/);
  assert.match(cls(nameNode), /line-clamp-2/);
  assert.match(cls(nameNode), /break-words/);
  assert.match(cls(nameNode), /text-\[19px\]/);
  const amount = all(card, (n) => textOf(n) === `${screenMoney(1234500)}` && /text-\[24px\]/.test(cls(n)))[0];
  assert.ok(amount, "amount at 24px");
  // 4k (21 Nov 2026): the top row is a grid; the amount has the auto (content-sized) column, so it never shrinks.
  assert.match(cls(amount), /col-start-2/);
  assert.match(cls(amount), /whitespace-nowrap/);
  assert.ok(all(card, (n) => /grid-cols-\[minmax\(0,1fr\)_auto\]/.test(cls(n)))[0], "the name/amount grid");
  assert.ok(!/amount-fit/.test(cls(amount)), "never shrunk");
});

test("46 uses the shared header with Back", () => {
  const source = readFileSync(new URL("../src/pos/SupplierScreens.jsx", import.meta.url), "utf8");
  assert.match(source.slice(source.indexOf("export function YouOweSuppliers")), /<ScreenHeader [^>]*onBack=\{onBack\}/);
});

// Item 1 (11 Nov 2026): the Pay sheet.
async function openPaySheet(name) {
  const view = await mount([supplier({ name, phone: "0241234567", balancePesewas: 1234500 })]);
  const pay = all(view.tree, (n) => n.type === "button" && /^Pay /.test(n.props["aria-label"] ?? ""))[0];
  pay.props.onClick();
  const tree = view.rerender().tree;
  const sheet = all(tree, (n) => n.props.role === "dialog")[0];
  assert.ok(sheet, "Pay sheet is open");
  return sheet;
}

test("46 Pay sheet: a long supplier name wraps in the title and cannot run past the sheet at 360px", async () => {
  const longName = "Nana Akosua Frimpomaa-Boateng Wholesale Distributors and Sons Limited";
  const sheet = await openPaySheet(longName);
  const title = all(sheet, (n) => n.type === "h2" && n.props["data-sheet-title"] === "supplier-pay")[0];
  assert.equal(textOf(title), `Pay ${longName}`);
  const classes = cls(title).split(/\s+/);
  assert.ok(classes.includes("[overflow-wrap:anywhere]"), "overflow-wrap anywhere");
  assert.ok(classes.includes("min-w-0"));
  assert.ok(!classes.some((c) => /^(truncate|whitespace-nowrap|line-clamp-)/.test(c)), "the title wraps onto more lines, never cut");
  // sweep_30b point 43 (23 Dec 2026): a sheet with the grab handle, as every sheet (was a floating card).
  const panel = all(sheet, (n) => n.type === "div" && /rounded-t-\[28px\]/.test(cls(n)))[0];
  assert.equal(all(panel, (n) => n.props["data-sheet-handle"] !== undefined).length, 1);
  assert.match(cls(panel), /\bw-full\b/);
  assert.match(cls(panel), /\bmin-w-0\b/);
});

test("46 Pay sheet: Record payment (green) and Cancel (outlined) are both full width and 52px, Cancel below", async () => {
  const sheet = await openPaySheet("Kofi Wholesale");
  const buttons = all(sheet, (n) => n.type === "button");
  const record = buttons.find((n) => textOf(n) === "Record payment");
  const cancel = buttons.find((n) => textOf(n) === "Cancel");
  assert.ok(record && cancel);
  assert.ok(buttons.indexOf(record) < buttons.indexOf(cancel), "Cancel is below Record payment");
  for (const button of [record, cancel]) {
    const c = cls(button).split(/\s+/);
    assert.ok(c.includes("w-full"), `${textOf(button)} full width`);
    assert.ok(c.includes("h-[52px]"), `${textOf(button)} 52px`);
    assert.ok(!c.some((x) => /^min-h-/.test(x)), `${textOf(button)} has no taller minimum`);
  }
  assert.match(cls(record), /(^|\s)bg-primary(\s|$)/);
  // Soft look run 3 (rules_global.visual_system point 2): Cancel is a secondary button, the tint with no outline
  // (was white with a 2px dark outline); still a real button, not plain text, and clearly not the green action.
  assert.match(cls(cancel), /border-edge-deep! bg-white/); // 16b a: white with the hairline
  assert.doesNotMatch(cls(cancel), /border-2|bg-emerald-900|bg-primary/);
});

test("46 Pay sheet: an amount above what is owed says why Record payment is off", async () => {
  const view = await mount([supplier({ name: "Kofi Wholesale", balancePesewas: 10000 })]);
  all(view.tree, (n) => n.type === "button" && n.props["aria-label"] === "Pay Kofi Wholesale")[0].props.onClick();
  view.rerender();
  const hints = () => all(view.tree, (n) => n.type?.name === "FieldHint").map((n) => textOf(n));
  const record = () => all(view.tree, (n) => n.type === "button" && textOf(n) === "Record payment")[0];
  const type = (value) => { all(view.tree, (n) => n.type?.name === "AmountInput")[0].props.onChange(value); view.rerender(); };
  assert.deepEqual(hints(), [], "the full balance is filled in");
  type("100.01");
  assert.deepEqual(hints(), ["The amount is higher than what you owe this supplier."]);
  assert.equal(record().props.disabled, true);
  type("");
  // ITEM 46 (disabled reasons): an empty amount leaves Record payment off, so it says why (existing words).
  assert.deepEqual(hints(), ["Enter an amount"], "an empty amount says what to do");
  assert.equal(record().props.disabled, true);
  assert.equal(record().props["aria-describedby"], "supplier-pay-why");
  type("100.00");
  assert.deepEqual(hints(), []);
  assert.equal(record().props.disabled, false);
});

test("46 Pay sheet: a lowercase stored name is shown capitalised; the stored name is unchanged", async () => {
  const input = [supplier({ name: "kofi wholesale", phone: "0241234567" })];
  const view = await mount(input);
  all(view.tree, (n) => n.type === "button" && n.props["aria-label"] === "Pay Kofi Wholesale")[0].props.onClick();
  const sheet = all(view.rerender().tree, (n) => n.props.role === "dialog")[0];
  assert.equal(textOf(all(sheet, (n) => n.type === "h2")[0]), "Pay Kofi Wholesale");
  assert.equal(input[0].name, "kofi wholesale");
});

test("46 the due date sits under the tag as dd/mm/yyyy (Was due for late ones, none without a date)", async () => {
  const late = dayOffset(-2);
  const soon = dayOffset(5);
  const tree = (await mount([
    supplier({ name: "Late", nextDueDate: late, dueStatus: "late" }),
    supplier({ name: "Soon", nextDueDate: soon, dueStatus: "upcoming" }),
    supplier({ name: "Nodate" })
  ])).tree;
  const fmt = (iso) => iso.split("-").reverse().join("/");
  const dateOf = (name) => all(cardOf(tree, name), (n) => n.props["data-party-date"] !== undefined)[0];
  assert.equal(textOf(dateOf("Late")), `Was due ${fmt(late)}`);
  assert.equal(textOf(dateOf("Soon")), `Due ${fmt(soon)}`);
  assert.equal(dateOf("Nodate"), undefined);
  assert.equal(all(tree, (n) => n.props["data-supplier-grid"] !== undefined).length, 1);
});

// Soft look run 3 (rules_global.visual_system point 2): "outlined green" is now the secondary tint (no outline);
// the rule kept: solid green only for Late and Due in 3 days or less, the lighter look otherwise.
test("46 Pay is solid green only for Late and Due in 3 days or less, outlined green otherwise", async () => {
  const tree = (await mount([
    supplier({ name: "Late", nextDueDate: dayOffset(-1), dueStatus: "late" }),
    supplier({ name: "Today", nextDueDate: dayOffset(0), dueStatus: "today" }),
    supplier({ name: "Three", nextDueDate: dayOffset(3), dueStatus: "upcoming" }),
    supplier({ name: "Four", nextDueDate: dayOffset(4), dueStatus: "upcoming" }),
    supplier({ name: "Nodate" })
  ])).tree;
  const pay = (name) => cls(all(tree, (n) => n.type === "button" && n.props["aria-label"] === `Pay ${name}`)[0]);
  for (const name of ["Late", "Today", "Three"]) assert.match(pay(name), /(^|\s)bg-primary(\s|$)/, name);
  for (const name of ["Four", "Nodate"]) {
    assert.match(pay(name), /border-edge-deep! bg-white/, name);
    assert.match(pay(name), /\btext-primary-ink\b/, name);
    assert.ok(!/bg-emerald-900|bg-primary/.test(pay(name)), name);
  }
});

test("46 Pay has the same width on every card: the Call slot stays reserved and empty without a number", async () => {
  const tree = (await mount([
    supplier({ name: "WithPhone", phone: "0241234567" }),
    supplier({ name: "NoPhone", phone: "" })
  ])).tree;
  const slots = (name) => all(cardOf(tree, name), (n) => n.props["data-call-slot"] !== undefined);
  assert.equal(slots("WithPhone").length, 0);
  assert.equal(slots("NoPhone").length, 1);
  assert.match(cls(slots("NoPhone")[0]), /w-\[52px\]/);
  assert.equal(slots("NoPhone")[0].props["aria-hidden"], "true");
  const payClass = (name) => cls(all(cardOf(tree, name), (n) => n.type === "button" && /^Pay /.test(n.props["aria-label"] ?? ""))[0]);
  assert.equal(payClass("WithPhone").replace(/bg-\S+|border-\S+|text-\S+/g, ""), payClass("NoPhone").replace(/bg-\S+|border-\S+|text-\S+/g, ""));
});
