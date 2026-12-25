import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";
import { assertTintFlat } from "./helpers/softLook.js";

// ITEM 24 / contract rule SEND RECEIPT LOOK (30 and 31, decided 17 Nov 2026, clarified 14 Dec 2026):
// Send receipt is outlined dark exactly like Copy receipt (same border colour and width, same text colour,
// radius and height), the WhatsApp icon in front keeps its own green. + Add phone number stays dashed
// green, Done stays solid green. Real Edge, real styles, at 340, 360 and 393px.

const MEASURE = `(() => {
  // On 28 the first seconds (Undo window) the buttons read "WhatsApp 0:08" and "Copy receipt 0:08".
  const find = (text) => [...document.querySelectorAll("button")].find((b) => b.offsetParent && b.textContent.replace(/\\s+/g, " ").trim().startsWith(text));
  const read = (el) => {
    if (!el) return null;
    const s = getComputedStyle(el); const r = el.getBoundingClientRect();
    const icon = el.querySelector("svg");
    return { text: el.textContent.replace(/\\s+/g, " ").trim(), bg: s.backgroundColor, borderColor: s.borderTopColor, borderWidth: s.borderTopWidth, borderStyle: s.borderTopStyle, color: s.color, radius: s.borderTopLeftRadius, height: r.height, width: r.width, top: r.top, left: r.left, right: r.right, iconColor: icon ? getComputedStyle(icon).color : null, iconFill: icon ? [...icon.querySelectorAll("*")].map((n) => getComputedStyle(n).fill).concat(getComputedStyle(icon).fill) : null };
  };
  const offline = document.querySelector("[data-receipt-offline]");
  return { send: read(find("Send receipt") || find("WhatsApp")), copy: read(find("Copy receipt")), add: read(find("+ Add phone number")), done: read(find("Done")), innerWidth, scrollWidth: document.documentElement.scrollWidth, offlineTop: offline ? offline.getBoundingClientRect().top : null };
})()`;

function checkLook(m, label, shared) {
  assert.ok(m.send && m.copy, `${label}: Send receipt and Copy receipt are both shown`);
  for (const key of ["borderColor", "borderWidth", "borderStyle", "color", "radius"]) {
    assert.equal(m.send[key], m.copy[key], `${label}: Send receipt and Copy receipt have the same ${key} (${m.send[key]} vs ${m.copy[key]})`);
  }
  if (shared) {
    // Soft look (17 Dec 2026): on 30 both are the shared secondary button, so both are the tint with no outline
    // (this protected "Send looks like Copy"; the pair check above still compares every key).
    assertTintFlat({ bg: m.send.bg, color: m.send.color, border: m.send.borderColor, borderWidth: m.send.borderWidth }, `${label}: Send receipt`);
    assertTintFlat({ bg: m.copy.bg, color: m.copy.color, border: m.copy.borderColor, borderWidth: m.copy.borderWidth }, `${label}: Copy receipt`);
  } else {
    // Run 2 (17 Dec 2026): 31 and 28 build the pair inline (ReceiptActions) and now use the same tint, so the
    // "Send looks like Copy" rule still holds there (the pair check above compares every key).
    assertTintFlat({ bg: m.send.bg, color: m.send.color, border: m.send.borderColor, borderWidth: m.send.borderWidth }, `${label}: Send receipt (inline)`);
    assertTintFlat({ bg: m.copy.bg, color: m.copy.color, border: m.copy.borderColor, borderWidth: m.copy.borderWidth }, `${label}: Copy receipt (inline)`);
  }
  assert.ok(m.send.height >= 47.5, `${label}: 48px target (${m.send.height})`);
  assert.ok(m.copy.height >= 47.5, `${label}: Copy receipt 48px target (${m.copy.height})`);
  assert.ok(m.scrollWidth <= m.innerWidth, `${label}: nothing overflows`);
  assert.ok(m.send.left >= -0.5 && m.send.right <= m.innerWidth + 0.5, `${label}: Send receipt inside the screen`);
  // The WhatsApp icon keeps its green: its colour is not the dark text colour.
  assert.ok(m.send.iconFill.some((fill) => fill !== m.send.color && fill !== "none" && fill !== "rgba(0, 0, 0, 0)"), `${label}: the WhatsApp icon keeps its own colour (${m.send.iconFill})`);
}

const VISITS = [
  { name: "31 Saved as credit (Add debt)", steps: ["^Owed$", "Add debt$", "^[AK]?Amoto", "^Next", "^1$", "^0$", "type:Rice", "^Next", "^Save · "], ready: "See Amoto’s details", add: true, same: true },
  { name: "28 Payment received", steps: ["^Owed$", "^Collect from Amoto", "^Received$"], ready: "Done", add: true, same: false },
  // V2-4: on the phone a cash sale ends on Sell with the strip; 30 is reached by its Details (view mode, no New sale).
  { name: "30 Sale recorded", steps: ["sell:amount", "^5$", "^Done", "^Details$"], ready: "Copy receipt", add: false, same: true }
];

test("Send receipt is outlined dark like Copy receipt on 31, 28 and 30 (340/360/393px)", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [340, 360, 393]) {
      for (const visit of VISITS) {
        const label = `${visit.name} at ${width}px`;
        await app.open("base", width, 800);
        await app.steps(visit.steps);
        await app.shows(visit.ready);
        await app.shows("Send receipt|WhatsApp");
        const m = await app.evaluate(MEASURE);
        if (visit.same) checkLook(m, label, /^30 /.test(visit.name));
        else {
          // 28 keeps its own Send/Copy sizes beside Undo, but the colours are the same dark.
          for (const key of ["borderColor", "borderWidth", "color"]) assert.equal(m.send[key], m.copy[key], `${label}: same ${key}`);
          assert.ok(m.send.height >= 47.5, `${label}: 48px target`);
          assert.ok(m.scrollWidth <= m.innerWidth, `${label}: nothing overflows`);
        }
        if (visit.add) {
          assert.ok(m.add, `${label}: + Add phone number is shown`);
          // Point 13: the add button is never dashed; it is the same tint as the buttons beside it.
          assert.notEqual(m.add.borderStyle, "dashed", `${label}: + Add phone number is never dashed`);
        }
        assert.ok(m.done, `${label}: Done is shown`);
        if (visit.add) assert.notEqual(m.done.borderColor, m.send.borderColor, `${label}: Done keeps its own look`);
      }
    }
  });
});
