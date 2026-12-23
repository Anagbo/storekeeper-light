import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/db/db.js";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { hasRole } from "./helpers/themeColours.js";
import { weightRole } from "./helpers/weights.js";

after(async () => {
  db.close();
  await db.delete();
});

async function mount() {
  const { default: BackupRestore } = await loadJsx("src/pos/BackupRestore.jsx");
  return render({ type: BackupRestore, props: { onBack: () => {} } });
}
const all = (tree, test) => [...walk(tree)].filter((node) => node.props && test(node));
const cls = (node) => String(node.props.className ?? "");
const button = (tree, label) => all(tree, (n) => n.type === "button" && textOf(n).trim() === label)[0];
const section = (tree, id) => all(tree, (n) => n.type === "section" && n.props["aria-labelledby"] === id)[0];
const icons = (node) => all(node, (n) => n.type === "svg");
const iconNamed = (node, name) => all(node, (n) => n.type === "svg" && n.props["data-icon"] === name)[0];

test("71 look: intro line, exact card texts, in order", async () => {
  const text = textOf((await mount()).tree);
  const order = [
    "Backup and restore",
    "Keep a copy of your sales, debts and items. It works without internet.",
    "Save a backup",
    "Saves one file on this phone with all your records.",
    "This file has your customers’ names, phone numbers and what they owe. Keep it private.",
    "Download backup",
    "Restore from a backup",
    "Adds the records from a backup file to this phone. Matching records are updated. Nothing here is deleted.",
    "Choose backup file"
  ];
  let at = -1;
  for (const piece of order) {
    const next = text.indexOf(piece, at + 1);
    assert.ok(next > at, `missing or out of order: ${piece}`);
    at = next;
  }
});

test("71 look: a green download icon and a green upload icon sit before the card headings", async () => {
  const { tree } = await mount();
  for (const [id, name] of [["backup-save-title", "download"], ["backup-restore-title", "upload"]]) {
    const card = section(tree, id);
    const heading = all(card, (n) => n.type === "h2")[0];
    const icon = iconNamed(card, name);
    assert.ok(icon, `${name} icon present`);
    assert.equal(icon.props["aria-hidden"], "true");
    assert.match(cls(icon), /\btext-primary(-alt)?(?![-\w])/);
    const nodes = [...walk(card)];
    assert.ok(nodes.indexOf(icon) < nodes.indexOf(heading), "icon comes before the heading");
  }
});

test("71 look: both buttons are 56px, bold 800 18px, with the right colours and accessible names", async () => {
  const { tree } = await mount();
  const download = button(tree, "Download backup");
  const choose = button(tree, "Choose backup file");
  assert.ok(download && choose, "accessible names Download backup and Choose backup file");
  for (const item of [download, choose]) {
    assert.match(cls(item), /\bh-14\b/);
    assert.equal(weightRole(cls(item)), "button", "the button weight");
    assert.match(cls(item), /text-\[18px\]/);
    assert.doesNotMatch(cls(item), /min-h-/);
  }
  assert.ok(hasRole(download, "bg-primary-alt"), "the green fill");
  assert.ok(hasRole(download, "text-on-primary"), "white text");
  // Soft look run 3 (rules_global.visual_system point 2): Choose backup file is a secondary button, the tint with no
  // outline (was white with a 2px #0F172A border); still clearly not the green action.
  assert.match(cls(choose), /bg-white text-primary-ink/); // 16b a: the secondary look is white
  assert.match(cls(choose), /border-edge-deep!/);
  assert.match(cls(choose), /\btext-primary-ink\b/);
  assert.match(cls(choose), /border-transparent/);
  assert.doesNotMatch(cls(choose), /bg-\[#03543F\]|(bg|border)-(emerald|primary)|text-(emerald|on-primary)/);
  for (const item of [download, choose]) for (const svg of icons(item)) assert.equal(svg.props["aria-hidden"], "true");
});

// The phone (no layout provider) draws two boxes with the title above each (11 Dec 2026); the flat look on wide is
// checked in real Edge (settingsFlatPanesEdge.test.js, settingsBoxedPhoneEdge.test.js).
test("71 look (phone): boxed sections, heading and text sizes, gap between sections", async () => {
  const { tree } = await mount();
  for (const id of ["backup-save-title", "backup-restore-title"]) {
    const card = section(tree, id);
    assert.doesNotMatch(cls(card), /rounded-|bg-light-tile|border-edge-strong|\bp-4\b/, "the section itself carries no card");
    // Soft look run 3: the Settings list card edge is the 1px #E2E8F0 hairline (was 2px slate-300); still a bordered box.
    const box = all(card, (n) => /rounded-\[18px\]/.test(cls(n)) && /\bborder border-edge(?![-\w])/.test(cls(n)) && /p-\[14px\]/.test(cls(n)))[0];
    assert.ok(box, "a bordered box (the Settings list card look) with 14px padding");
    assert.equal(all(box, (n) => n.type === "h2").length, 0, "the title sits outside the box");
    const heading = all(card, (n) => n.type === "h2")[0];
    // rules_global.screen_hierarchy: the title above the box is the shared section heading.
    assert.notEqual(heading.props["data-section-heading"], undefined, "the shared SectionHeading");
    assert.match(cls(heading), /text-\[22px\]/);
    // sweep_30b point 27 (23 Dec 2026): what a card does is normal 17px text in the body colour, not a 13px helper line.
    assert.match(cls(all(card, (n) => n.type === "p")[0]), /\btext-\[17px\] font-body text-\[#0F172A\]/);
  }
  const wrapper = all(tree, (n) => /gap-\[14px\]/.test(cls(n)));
  assert.ok(wrapper.length >= 1, "14px gap around the two sections");
});
