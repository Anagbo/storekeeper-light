import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadJsx } from "./helpers/renderJsx.js";

// rules_global.button_system.add_variants (20 Nov 2026): every Split payment control keeps its joined icons
// (cash + phone, plus a person where Owe can be part of the split, with the small plus signs BETWEEN them)
// and has no separate "+" symbol before the label. Accessible name "Split payment".
// split_payment_look (21 Nov 2026): every one of them is the add look (AddButton: dashed 2px dark green),
// on 15, 55, 19, 25/26 and their wide layouts (the same components); 19's selected state stays dashed.

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFileSync(`${root}/${file}`, "utf8");

// [file, label key, whether Owe can be part of the split]
// 15 has no Split tile since one_path_select_first (ITEM 27): every sale chooses its payment on 55.
const CONTROLS = [
  ["src/pos/ReviewAndPay.jsx", "review.split", true],
  ["src/pos/DebtCollection.jsx", "collect.splitPayment", false],
  ["src/pos/CreditScreens.jsx", "split.title", false]
];

test("every Split payment control contains the joined icons and no separate + before the label", () => {
  for (const [file, key, withOwe] of CONTROLS) {
    const source = read(file);
    const at = source.lastIndexOf(`t("${key}")`);
    assert.ok(at > 0, `${file}: uses ${key}`);
    const before = source.slice(Math.max(0, at - 700), at);
    const icons = withOwe ? /<SplitIcons? (withOwe )?size=\{\d+\} \/>/ : /<SplitIcons size=\{\d+\} \/>/;
    assert.match(before, icons, `${file}: joined icons ${withOwe ? "with Owe" : "(Cash + MoMo)"} before the label`);
    // The control that holds the label draws no "+" of its own (AddButton must say plus={false}).
    const control = before.slice(Math.max(before.lastIndexOf("<AddButton"), before.lastIndexOf("<PosSecondaryButton"), before.lastIndexOf("<button")));
    if (control.startsWith("<AddButton")) assert.match(control, /plus=\{false\}/, `${file}: AddButton without its own +`);
    assert.doesNotMatch(control, />\s*\+\s*</, `${file}: no stray + symbol`);
  }
  // Each tile is named "Split payment" for screen readers; the icons are hidden from them.
  assert.match(read("src/pos/DebtCollection.jsx"), /aria-label=\{t\("collect\.splitPayment"\)\}/);
  assert.doesNotMatch(read("src/pos/Sell.jsx"), /t\("sell\.split"\)/, "15 has no Split tile");
  assert.match(read("src/pos/ReviewAndPay.jsx"), /aria-label=\{t\("review\.split"\)\}/);
  assert.match(read("src/pos/CreditScreens.jsx"), /aria-label=\{t\("split\.title"\)\}/);
});

// one_path_select_first 1 (ITEM 27): 15 Sell has no payment row, so no Split tile (it was the SplitTrio tile,
// c1b1320); Split payment is chosen on 55.
test("15 Sell: no Split tile (the payment is chosen on 55)", async () => {
  const { default: Sell } = await loadJsx("src/pos/Sell.jsx");
  const { render, walk, textOf } = await import("./helpers/renderJsx.js");
  for (const params of [{}, { amountPesewas: 500 }]) {
    const view = render({ type: Sell, props: { params, onNavigate() {}, onUpdateParams() {} } });
    const tile = [...walk(view.tree)].find((node) => node.type === "button" && (node.props["aria-label"] === "Split payment" || textOf(node).trim() === "Split"));
    assert.equal(tile, undefined, "no Split tile on 15");
    assert.equal([...walk(view.tree)].some((node) => node.props?.["data-split-trio"] !== undefined), false);
  }
});

test("every Split payment control is the add look (AddButton), never the other look or a plain tile", () => {
  for (const [file, key] of CONTROLS) {
    const source = read(file);
    const at = source.lastIndexOf(`t("${key}")`);
    const before = source.slice(0, at);
    const opener = Math.max(before.lastIndexOf("<AddButton"), before.lastIndexOf("<PosSecondaryButton"), before.lastIndexOf("<button"));
    assert.ok(before.startsWith("<AddButton", opener), `${file}: the control holding ${key} is an AddButton`);
    // Nothing between the opening tag and the label closes it (the label is inside the AddButton).
    assert.doesNotMatch(source.slice(opener, at), /<\/AddButton>/, `${file}: ${key} is inside the AddButton`);
  }
});

// Point 13 (17 Dec 2026): no dashed buttons. This protected "every state of the add button is one consistent look".
test("AddButton is the secondary tint (never dashed); pressed (19 chosen) is mint with a 2px border and a tick; disabled is the disabled grey", async () => {
  const { AddButton } = await loadJsx("src/pos/PosComponents.jsx");
  const plain = AddButton({ plus: false, children: "Split payment" });
  const pressed = AddButton({ plus: false, pressed: true, children: "Split payment" });
  const notPressed = AddButton({ plus: false, pressed: false, children: "Split payment" });
  const disabled = AddButton({ plus: false, disabled: true, children: "Split payment" });
  for (const [name, element] of [["plain", plain], ["pressed", pressed], ["not pressed", notPressed], ["disabled", disabled]]) {
    const classes = element.props.className.split(/\s+/);
    assert.ok(!classes.includes("border-dashed"), `${name}: never dashed`);
    assert.ok(classes.includes("border-2"), `${name}: keeps its 2px frame (transparent unless chosen, so the size never changes)`);
    assert.equal(element.props["data-look"], "add", `${name}: data-look add`);
  }
  assert.ok(pressed.props.className.split(/\s+/).includes("bg-light"), "pressed: the mint #D1FAE5 fill of the tiles beside it");
  assert.ok(pressed.props.className.split(/\s+/).includes("border-primary-alt"), "pressed: the 2px dark-green border");
  assert.ok(JSON.stringify(pressed.props.children).includes("data-add-tick"), "pressed: the tick (never colour alone)");
  for (const [name, element] of [["plain", plain], ["not pressed", notPressed]]) {
    assert.ok(element.props.className.includes("border-edge-strong! bg-white") && element.props.className.includes("text-primary-ink"), `${name}: the secondary look (16b a: white, hairline)`);
  }
  assert.equal(pressed.props["aria-pressed"], true);
  assert.equal(notPressed.props["aria-pressed"], false);
  assert.equal(plain.props["aria-pressed"], undefined, "no aria-pressed when the button is not a choice");
  assert.ok(disabled.props.disabled && disabled.props.className.includes("disabled:bg-[#E2E8F0]") && disabled.props.className.includes("disabled:text-[#64748B]"), "disabled: the disabled grey, never faded white");
});

test("the shared SplitIcons puts the plus signs between the icons, not before the first", async () => {
  const source = read("src/pos/PosComponents.jsx");
  const body = source.slice(source.indexOf("export function SplitIcons"));
  const order = [...body.slice(0, body.indexOf("\n}\n")).matchAll(/<Banknote|<Smartphone|<UserRound|\{plusSize\}|className=\{plusSize\}/g)].map((m) => m[0]);
  assert.deepEqual(order.slice(0, 3), ["<Banknote", "className={plusSize}", "<Smartphone"], "cash + phone");
});

test("19 shows the cash + phone icons with the label Split payment", () => {
  const source = read("src/pos/CreditScreens.jsx");
  assert.match(source, /aria-label=\{t\("split\.title"\)\}[\s\S]{0,700}<SplitIcons size=\{16\} \/>\s*<span[^>]*>\{t\("split\.title"\)\}<\/span>/);
});
