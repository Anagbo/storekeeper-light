import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { weightRole } from "./helpers/weights.js";

// The one Back button (wiring rules_global.back_button, decided 16 Nov 2026): an arrow-left SVG
// icon then the word "Back", bold 800, 18px, 52px tall, 2px #0F172A border. No "\u2039" character.
test("PosBackButton: arrow-left icon plus the word Back, looks like the prototype, only calls what it is given", async () => {
  const { PosBackButton } = await loadJsx("src/pos/PosComponents.jsx");
  let clicks = 0;
  const view = render({ type: PosBackButton, props: { onClick: () => { clicks += 1; } } });
  const button = [...walk(view.tree)].find((node) => node.type === "button");
  assert.equal(textOf(button).trim(), "Back", "the word stays, no \u2039");
  assert.equal(button.props["aria-label"], "Back", "the name stays Back");
  assert.equal(button.props.type, "button");
  // Soft look (17 Dec 2026): same size, radius, type and gap; no dark outline (a 2px dark border class would
  // fail here: it protected "Back looks like the other button"). 16b a (17 Dec 2026): the secondary look is
  // white with a 1px #94A3B8 line (sweep_30b point 1) (was the tint #EEF5F0).
  for (const cls of ["h-[52px]", "text-[18px]", "bg-white", "border!", "border-edge-deep!", "text-primary-ink", "rounded-control", "gap-1.5"]) {
    assert.ok(button.props.className.split(/\s+/).includes(cls), `class ${cls}`);
  }
  for (const cls of ["border-2", "border-[#0F172A]", "bg-[#EEF5F0]"]) {
    assert.ok(!button.props.className.split(/\s+/).includes(cls), `no ${cls} at rest`);
  }
  assert.equal(weightRole(button), "button", "type weights: the button role (600)");
  const svg = [...walk(button)].find((node) => node.type === "svg");
  assert.ok(svg, "an SVG icon");
  assert.equal(svg.props.viewBox, "0 0 24 24");
  assert.equal(String(svg.props.width), "24");
  assert.equal(String(svg.props.height), "24");
  assert.equal(svg.props.stroke, "currentColor");
  assert.equal(String(svg.props.strokeWidth), "2.6");
  assert.equal(svg.props.strokeLinecap, "round");
  assert.equal(svg.props.strokeLinejoin, "round");
  assert.equal(svg.props.fill, "none");
  assert.equal(String(svg.props["aria-hidden"]), "true");
  const path = [...walk(svg)].find((node) => node.type === "path");
  assert.equal(path.props.d, "M19 12H5M11 5l-7 7 7 7");
  const children = [...walk(button)].filter((node) => node !== button && (node.type === "svg" || typeof node === "string"));
  assert.equal(children[0].type, "svg", "the icon comes before the word");
  button.props.onClick();
  assert.equal(clicks, 1);
  const disabled = render({ type: PosBackButton, props: { onClick() {}, disabled: true, "aria-label": "Back to Home" } });
  const off = [...walk(disabled.tree)].find((node) => node.type === "button");
  assert.equal(off.props.disabled, true);
  assert.equal(off.props["aria-label"], "Back to Home", "a screen can give its own name");
});

const posSources = () => {
  const dir = new URL("../src/pos/", import.meta.url);
  return readdirSync(dir, { recursive: true })
    .filter((name) => /\.(jsx?|css)$/.test(name))
    .map((name) => [name, readFileSync(new URL(name.replaceAll("\\", "/"), dir), "utf8")]);
};

test("the text character \u2039 is not used in any POS source", () => {
  const found = posSources().filter(([, source]) => source.includes("\u2039")).map(([name]) => name);
  assert.deepEqual(found, []);
});

test("no screen draws its own Back button: every Back comes from PosBackButton", () => {
  const problems = [];
  for (const [file, source] of posSources().filter(([name]) => name.endsWith(".jsx") && name !== "PosComponents.jsx")) {
    if (/<PosSecondaryButton[^>]*>\s*(?:\u2039\s*)?(?:\{t\("[a-zA-Z]+\.back"\)\}|Back)\s*<\/PosSecondaryButton>/.test(source)) problems.push(`${file}: a Back made from PosSecondaryButton`);
    if (/<button[^>]*onClick=\{onBack\}[^>]*>\s*(?:\u2039|<ArrowLeft|\{t\("[a-zA-Z]+\.back"\)\}|Back\b)/.test(source)) problems.push(`${file}: a hand-made Back button`);
    // A "*.back" text may only be an aria-label passed to PosBackButton, never the visible label of another element.
    if (/>\s*\{t\("[a-zA-Z]+\.back"\)\}/.test(source)) problems.push(`${file}: a "*.back" text shown outside PosBackButton`);
    if (/>\s*(?:\u2039\s*)?Back\s*</.test(source)) problems.push(`${file}: a literal Back label`);
  }
  assert.deepEqual(problems, []);
});

// rules_global.back_button.bottom_rule (14 Dec 2026): PosBottomRow is the only place that builds the
// bottom row (Back to the left of the main button).
test("PosBottomRow: Back (56px) then the main button in the shared grid, pinned on phone only", async () => {
  const { PosBottomRow } = await loadJsx("src/pos/PosComponents.jsx");
  let backs = 0;
  const onBack = () => { backs += 1; };
  const main = { type: "button", props: { "data-main": "", children: "Next" } };
  const row = (props) => [...walk(render({ type: PosBottomRow, props: { onBack, children: main, ...props } }).tree)].find((node) => node.props?.["data-pos-bottom-row"] === "");
  const phone = row({});
  const classes = phone.props.className.split(/\s+/);
  for (const cls of ["grid", "grid-cols-[auto_minmax(0,1fr)]", "gap-2", "sticky", "bottom-0", "mt-auto", "bg-white", "pb-[calc(env(safe-area-inset-bottom)+12px)]"]) assert.ok(classes.includes(cls), `class ${cls}`);
  const buttons = [...walk(phone)].filter((node) => node.type === "button");
  assert.equal(buttons[0].props["aria-label"], "Back", "Back first (focus and reading order)");
  assert.ok(buttons[0].props.className.split(/\s+/).includes("h-14!"), "Back 56px");
  assert.equal(buttons[1].props["data-main"], "", "then the main button");
  buttons[0].props.onClick();
  assert.equal(backs, 1, "Back calls the screen's own handler");
  const inBar = row({ inBar: true }).props.className.split(/\s+/);
  assert.ok(!inBar.includes("sticky") && !inBar.includes("mt-auto"), "inside a pinned bar it adds no pinning");
});

test("no screen builds the Back bottom row by hand: it comes from PosBottomRow", () => {
  const problems = [];
  for (const [file, source] of posSources().filter(([name]) => name.endsWith(".jsx") && name !== "PosComponents.jsx")) {
    if (/grid-cols-\[auto_minmax\(0,1fr\)\][^>]*>\s*<PosBackButton/.test(source)) problems.push(`${file}: a hand-built Back bottom row`);
    // A pinned row only sticks when its page is not a scroll box of its own (BOTTOM_ROW_PAGE; AuthPage pinned has it).
    if (/<PosBottomRow(?![^>]*\binBar\b)/.test(source) && !source.includes("BOTTOM_ROW_PAGE") && !/<AuthPage\b[^>]*\bpinned\b/.test(source)) problems.push(`${file}: a pinned PosBottomRow on a page without BOTTOM_ROW_PAGE`);
  }
  assert.deepEqual(problems, []);
});

test("PlannedScreen's Back is the shared PosBackButton", async () => {
  const { default: PlannedScreen } = await loadJsx("src/pos/PlannedScreen.jsx");
  const view = render({ type: PlannedScreen, props: { route: "NoSuchScreen", params: {}, onBack() {}, onOpenBackup() {} } });
  assert.ok([...walk(view.tree)].some((node) => node.type?.name === "PosBackButton"), "uses PosBackButton");
});
