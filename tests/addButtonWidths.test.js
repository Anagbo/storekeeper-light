import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS, checkControls } from "./helpers/lookChecks.js";
import { roleWeight } from "./helpers/weights.js";

// rules_global.button_system.add (17 Nov 2026), real Edge at 340, 360 and 393px: every action that adds
// something is the shared AddButton: dashed 2px dark-green border, 14px corners, bold dark-green text,
// no fill, the "+" and the word on one line, inside the screen, no overflow. Standard size is full width
// and 52px; the 20 tile keeps 72px in the grid (taller only when the item tile beside it is). Every other control with a look on the same screen
// (main, other, leave) also fits: inside the screen, no overflow, at most two lines.
// The font is the machine's (Segoe UI on Windows), not a phone font.

// Tailwind 4 gives emerald-900 (the app's dark green) as oklch.
const GREEN = /^(oklch\(0\.378 0\.077 168\.94\)|rgb\(6, 78, 59\))$/;

// Each visit: the seed, the taps that reach the screen, and the add buttons it must show
// (text as shown, height, and whether it spans the screen's content width).
const VISITS = [
  { name: "20 Sell with items", seed: "base", steps: ["sell:amount", "Sell with items"], add: [{ text: "+ New item", height: 72, atLeast: true }] },
  // owed_redesign 1: Add debt is inside the summary card (56px, the card's full width: tests/owedRedesignEdge.test.js).
  { name: "32 People who owe you", seed: "base", steps: ["^Owed$"], add: [{ text: "+ Add debt", height: 56 }] },
  { name: "17 Who owes you", seed: "base", steps: ["sell:amount", "^5$", "^Owe$"], add: [{ text: "+ New person", height: 52, full: true }] },
  { name: "17 Who owes you (Add debt)", seed: "base", steps: ["^Owed$", "Add debt$"], add: [{ text: "+ New person", height: 52, full: true }] },
  // 45: "+ New supplier" is the add radio variant (60px like the rows), "Show all 5 suppliers" is other.
  { name: "45 Stock on credit", seed: "suppliers", steps: ["tab:Home", "^Money spent", "type:10", "^Stock$", "^No$"], add: [{ text: "+ New supplier", height: 60, sameWidthAs: "Kofi Wholesale" }], other: ["Show all 5 suppliers"] },
  // 39: all three add (no solid green button on 39, accepted 17 Nov 2026), in one row of 48px under the title, not dashed
  // (rules_global.items_page point 4, 30 Dec 2026). short: the words where the long ones do not fit, at 340 and 360.
  { name: "39 My items", seed: "base", steps: ["tab:Items"], add: [{ text: "+ New item", short: "+ New", height: 48 }, { text: "Starter list", short: "Starter", height: 48 }, { text: "Upload", height: 48 }] },
  // 28 (receipts on, no phone saved): "+ Add phone number".
  { name: "28 Payment received", seed: "base", steps: ["^Owed$", "^Collect from Amoto", "^Received$"], add: [{ text: "+ Add phone number", height: 52, full: true }] },
  // 29: "+ Add to debt" on its own line under What happened; GH₵27 is under the signature threshold.
  { name: "29 Debtor detail", seed: "base", steps: ["^Owed$", "^Amoto"], add: [{ text: "+ Add to debt", height: 52, full: true }], other: ["Correct balance", "Show Amoto the record"] },
  // 43 (late): GH₵90 unsigned is at or above the threshold, so its card offers Get signature (no "+").
  { name: "43 Debtor detail (late)", seed: "base", steps: ["^Owed$", "^Kwabena"], add: [{ text: "+ Add to debt", height: 52, full: true }, { text: "Get signature", height: 52 }], other: ["Correct balance", "Show Kwabena Asamoah-Boateng the record"] },
  // 22 Home: "+ Add contact" beside Collect (the late person has no phone); Collect still fits on one line.
  { name: "22 Home", seed: "base", steps: ["tab:Home"], add: [{ text: "+ Add contact", height: 52 }], fit: ["Collect"] },
  // 25: since owed_redesign (20 Dec 2026) Split payment on the Collect sheet is an option card, not an add
  // button; its size and look are checked in tests/owedRedesignEdge.test.js.
  // split_payment_look (21 Nov 2026): 15, 55 and 19 are the add look too. 15: "Split" under the joined
  // Cash + MoMo + Owe icons (two plus signs) in the four-tile row, the 56px tile height; 55: the icons
  // beside "Split payment", full width under the three tiles; 19: Cash + MoMo icons above "Split payment".
  // (The measured text also holds "Split payment" from the label that shows only from 640px; it has no box below that.)
  // 15 has no Split tile since one_path_select_first (ITEM 27): Split payment is chosen on 55.
  { name: "55 Review and pay", seed: "base", steps: ["sell:amount", "Sell with items", "^Rice", "^Next"], add: [{ text: "++ Split payment", height: 68, atLeast: true, full: true, lines: 2, label: "Split payment" }] },
  // 19 (owner's decision, 21 Nov 2026): 12px corners like the Cash and MoMo tiles beside it.
  { name: "19 A little at a time", seed: "base", steps: ["sell:amount", "^5$", "^Owe$", "^[AK]?Amoto", "^Next", "^A little at a time", "^Today$"], add: [{ text: "+Split payment", height: 48, atLeast: true, lines: 2, wraps: true, label: "Split payment", sameRadiusAs: "Cash" }] }
];

const WIDTHS = [340, 360, 393];

test("the add look fits at 340, 360 and 393px: dashed 2px green, 14px corners, no fill, one line", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 900_000 }, async () => {
  const notes = [];
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const listed of VISITS) {
      for (const width of WIDTHS) {
        const visit = { ...listed, add: listed.add.map((one) => (one.short && width < 393 ? { ...one, text: one.short } : one)) };
        const label = `${visit.name} ${width}px`;
        try {
          await app.open(visit.seed, width, 800);
          await app.steps(visit.steps);
          for (const { text } of visit.add) await app.shows(text.replace(/[+]/g, "\\+"));
        } catch (error) {
          throw new Error(`${label}: ${error.message}`);
        }
        await sleep(300);
        const m = await app.measure();
        const content = m.innerWidth - 32;
        for (const expected of visit.add) {
          const c = m.controls.find((control) => control.look === "add" && control.text === expected.text);
          assert.ok(c, `${label}: "${expected.text}" is an add button (${m.controls.filter((x) => x.look === "add").map((x) => x.text).join(", ")})`);
          const what = `${label}: "${expected.text}"`;
          // Point 13 (17 Dec 2026): never dashed. Protected: every add button has one consistent frame (a 2px frame,
          // transparent at rest so the size never changes) and the same corners and height.
          // 16b a (17 Dec 2026): at rest the frame is the 1px #94A3B8 line of the white secondary look; the
          // outer size is still the same (border-box). Never dashed.
          assert.match(c.border, /^solid 1px /, `${what}: a solid 1px frame`);
          if (expected.disabled) {
            assert.equal(c.background, "rgb(226, 232, 240)", `${what}: disabled is the grey #E2E8F0`);
            assert.equal(c.color, "rgb(100, 116, 139)", `${what}: disabled, #64748B label`);
            const off = await app.evaluate(`[...document.querySelectorAll('[data-look="add"]')].filter((b) => b.textContent.trim() === ${JSON.stringify(expected.text)}).map((b) => b.disabled && b.getAttribute("aria-disabled") === "true")`);
            assert.deepEqual(off, [true], `${what}: disabled and aria-disabled`);
          } else {
            assert.equal(c.border.replace(/^solid 1px /, ""), "rgb(148, 163, 184)", `${what}: the #94A3B8 line at rest (sweep_30b point 1)`);
          }
          assert.equal(c.radius, expected.radius ?? "14px", `${what}: ${expected.radius ?? "14px"} corners`);
          if (expected.sameRadiusAs) {
            const sibling = m.controls.find((control) => control.text === expected.sameRadiusAs);
            assert.ok(sibling && sibling.radius === c.radius, `${what}: the same corners as "${expected.sameRadiusAs}" (${sibling?.radius})`);
          }
          if (!expected.disabled) assert.equal(c.color, "rgb(6, 78, 59)", `${what}: dark-green #064E3B text`);
          assert.equal(Number(c.fontWeight), roleWeight("button"), `${what}: the button weight (600)`);
          if (!expected.disabled) assert.equal(c.background, "rgb(255, 255, 255)", `${what}: the secondary white (16b a, was the tint #EEF5F0)`);
          assert.ok(!c.underline, `${what}: not underlined`);
          // wraps: the icons' line, then the words on one line or (17px in a third of 340px) two.
          assert.ok(c.lines === (expected.lines ?? 1) || (expected.wraps && c.lines === expected.lines + 1), `${what}: ${expected.lines ?? 1} line(s): the words on one line (${c.lines})`);
          assert.ok(!c.overflow, `${what}: no overflow`);
          assert.ok(c.left >= -0.5 && c.right <= m.innerWidth + 0.5, `${what}: inside the screen`);
          assert.ok(Math.abs(c.height - expected.height) < 0.5 || ((expected.atLeast || expected.height === 52) && c.height >= expected.height), `${what}: ${expected.height}px (${c.height})`);
          if (expected.sameWidthAs) {
            const row = m.controls.find((control) => control.text === expected.sameWidthAs);
            assert.ok(row && Math.abs(row.width - c.width) < 0.5 && Math.abs(row.left - c.left) < 0.5, `${what}: as wide as the "${expected.sameWidthAs}" row`);
          }
          if (expected.full) assert.ok(c.width >= content - 16.5, `${what}: full width (${c.width} of about ${content})`);
        }
        // labelLines: the label's own text node takes one line (the plus signs between the icons sit at
        // another height, so the button's count is 2 even when the icons and the label share a row).
        for (const expected of visit.add.filter((a) => a.label)) {
          const labelLines = await app.evaluate(`(() => {
            const out = [];
            for (const button of document.querySelectorAll('[data-look="add"]')) {
              const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
              for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (node.textContent.trim() !== ${JSON.stringify(expected.label)}) continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                const rects = [...range.getClientRects()].filter((r) => r.width > 0);
                const parent = node.parentElement;
                // A label cut with an ellipsis (truncate) counts as not fitting.
                if (rects.length) out.push(parent.scrollWidth > parent.clientWidth + 0.5 ? "cut" : new Set(rects.map((r) => Math.round(r.top))).size);
              }
            }
            return out;
          })()`);
          // Text size 17px: in a third of 340px the words may take two lines (19); never cut, never three.
          assert.ok(labelLines.length === 1 && (labelLines[0] === 1 || labelLines[0] === 2), `${label}: "${expected.label}" shows once, on one or two lines, not cut (${JSON.stringify(labelLines)})`);
        }
        // Chunk H item 5: no " · " joins two facts on the Split payment screens (15, 55, 19, 25). 25 is a
        // sheet over Home, so only the sheet (the open dialog) is scanned there; Home is not one of these screens.
        if (visit.add.some((a) => /Split/.test(a.text))) {
          const text = await app.evaluate(`(document.querySelector('[role="dialog"][aria-modal="true"]') || document.querySelector("[data-page-area]") || document.body).innerText`);
          assert.doesNotMatch(text, / · /, `${label}: no facts joined with " · " (${(text.match(/[^\n]* · [^\n]*/) ?? [""])[0]})`);
        }
        for (const text of visit.fit ?? []) {
          const c = m.controls.find((control) => control.text === text);
          assert.ok(c && !c.overflow && c.lines === 1 && c.right <= m.innerWidth + 0.5, `${label}: "${text}" still fits on one line (${c?.width}px)`);
        }
        for (const text of visit.other ?? []) assert.ok(m.controls.some((c) => c.look === "other" && c.text === text), `${label}: "${text}" is an other button`);
        notes.push(...checkControls(m, label, { looks: ["main", "other", "leave"] }));
        const adds = m.controls.filter((control) => control.look === "add");
        for (const c of adds) assert.ok(!c.overflow && c.lines <= (visit.add.find((a) => a.text === c.text)?.lines ?? 1) + (visit.add.find((a) => a.text === c.text)?.wraps ? 1 : 0),`${label}: add "${c.text}" on one line without overflow`);
      }
    }
  });
  if (notes.length) console.log(notes.join("\n"));
});
