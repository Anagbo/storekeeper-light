import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS, checkControls } from "./helpers/lookChecks.js";

// rules_global.button_system.secondary_component (17 Nov 2026): the shared outlined button
// (PosSecondaryButton) is the exact "other" look: 2px #0F172A border, 52px or taller, 18px bold. Real
// Edge at 340, 360 and 393px on every screen that uses it and can be reached with seeded data: each
// "other" button sits inside the screen, its content never overflows, its label takes at most two lines
// (a third line is fixed with padding, never a shorter label), and the page never scrolls sideways.
// Not reached here: 59 (needs a failed phone request), 60 Change (needs the MoMo setup confirm), 71
// restore confirm (needs a backup file) and 32 Retry / Show more (an error or 25+ people); their labels
// (Pay another way, Cancel sale, Change, Restore, Cancel, Retry, Show more) are shorter than the ones
// checked here in the same or a wider column.
// The font is the machine's (Segoe UI on Windows), not a phone font.

// Each visit: the seed, the taps that reach the screen (regex sources), and the "other" labels it must show.
const VISITS = [
  { name: "31 Saved as credit", seed: "base", steps: ["sell:amount", "^5$", "^Owe$", "^[AK]?Amoto", "^Next", "^Save · "], expect: ["See Amoto’s details"] },
  { name: "31 Saved as credit, long name", seed: "longName", steps: ["sell:amount", "^5$", "^Owe$", "Nana Akosua", "^Next", "^Save · "], expect: ["See Nana Akosua Frimpomaa Asamoah-Boateng’s details"] },
  // sheet_no_back: these two have no Cancel; their other button is the X.
  { name: "29 Edit contact", seed: "base", steps: ["^Owed$", "^Amoto", "^Edit contact"], expect: [] },
  { name: "54 Correct balance", seed: "base", steps: ["^Owed$", "^Amoto", "^Correct balance"], expect: [] },
  // The app opens on Sell (layout_v2 point 2); Home's content is the Home slot.
  // rules_global.home_layout point 5: Today’s transactions is no button any more; Money spent is Home’s other button.
  { name: "22 Home", seed: "base", steps: ["tab:Home"], expect: ["Money spent"] },
  // 15 and 55: Split payment is the add look since split_payment_look (21 Nov 2026), checked in
  // tests/addButtonWidths.test.js.
  // The large amount dialog: Change amount is the main button, Yes, save the other (both 60px).
  { name: "Large amount dialog", seed: "base", steps: ["sell:amount", "^9$", "^0$", "^0$", "^0$", "^0$", "^Done"], expect: ["Yes, save"] },
  // 72: Clear is an other button (60px), Skip for now the leave button.
  { name: "72 Customer signs", seed: "base", steps: ["^Owed$", "^Kwabena", "^Get signature"], expect: ["Clear"], leave: ["Skip for now"] },
  { name: "25 Collect", seed: "base", steps: ["^Owed$", "^Collect from Amoto"], expect: ["See Amoto’s details"] },
  { name: "28 Payment received", seed: "base", steps: ["^Owed$", "^Collect from Amoto", "^Received$"], expect: ["See Amoto’s details"], danger: ["Undo"] },
  { name: "63 How customers pay me", seed: "base", steps: ["menu:open", "^Settings", "^MoMo payments"], expect: ["Set up"] },
  { name: "56 MoMo payment", seed: "base", steps: ["sell:amount", "^5$", "^MoMo$", "^Phone request", "^MTN", "type:0241234567", "^Save and verify"], expect: ["Customer already paid me directly"] },
  { name: "28 Payment received, long name", seed: "longName", steps: ["^Owed$", "^Collect from Nana", "^Received$"], expect: [], danger: ["Undo"] },
  // Items is a slot of the bottom bar, not a row of the account sheet (layout_v2 points 4 and 5).
  { name: "39 My items", seed: "base", steps: ["tab:Items"], expect: [] },
  { name: "40 Edit item", seed: "base", steps: ["tab:Items", "^Rice"], expect: [], danger: ["Delete"] },
  { name: "36 Your starter list from 39", seed: "base", steps: ["tab:Items", "Add from starter list"], expect: [] },
  { name: "35 What do you sell?", seed: "fresh", steps: ["^With items", "^Continue"], expect: ["More categories"], leave: ["Skip for now"] },
  { name: "36 Your starter list (setup)", seed: "fresh", steps: ["^With items", "^Continue", "^Provisions shop", "^Continue"], expect: [], leave: ["Skip, I’ll add items later"] },
  { name: "Debt saved", seed: "base", steps: ["^Owed$", "Add debt$", "^[AK]?Amoto", "^Next", "^1$", "^0$", "type:Rice", "^Next", "^Save · "], expect: ["See Amoto’s details"] }, // Amoto has no phone: the WhatsApp slot is the add-phone button (saved_credit_layout)
  // V2-4: on the phone a cash sale ends on Sell with the strip; 30 is its Details (view mode).
  { name: "30 Sale recorded", seed: "base", steps: ["sell:amount", "^5$", "^Done", "^Details$"], expect: [] },
  { name: "16 Split, editing a part", seed: "base", steps: ["sell:amount", "^5$", "^Split", "^Edit Cash amount"], expect: ["Cancel"] }
];

const WIDTHS = [340, 360, 393];

test("the other look (PosSecondaryButton) fits at 340, 360 and 393px on every screen that uses it", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 900_000 }, async () => {
  const notes = [];
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const visit of VISITS) {
      for (const width of WIDTHS) {
        try {
          await app.open(visit.seed, width, 800);
          await app.steps(visit.steps);
          for (const expected of [...visit.expect, ...(visit.danger ?? []), ...(visit.leave ?? [])]) await app.shows(expected);
        } catch (error) {
          throw new Error(`${visit.name} ${width}px: ${error.message}`);
        }
        await sleep(300);
        const m = await app.measure();
        const label = `${visit.name} ${width}px`;
        for (const expected of visit.expect) {
          assert.ok(m.controls.some((c) => c.look === "other" && c.text.includes(expected)), `${label}: "${expected}" is an other button`);
        }
        for (const expected of visit.danger ?? []) {
          assert.ok(m.controls.some((c) => c.look === "danger" && c.text.includes(expected)), `${label}: "${expected}" is the danger variant`);
        }
        for (const expected of visit.leave ?? []) {
          assert.ok(m.controls.some((c) => c.look === "leave" && c.text === expected), `${label}: "${expected}" is a leave button`);
        }
        notes.push(...checkControls(m, label, { looks: ["other", "leave", "danger"] }));
      }
    }
  });
  if (notes.length) console.log(notes.join("\n"));
});
