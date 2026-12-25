import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// WIDE BUTTON GRID (wiring 30, 31 and the 28 result), real Edge: on wide every button of the panel is one column wide
// (160px to 240px), every row centred under the panel; on the phone the stack is as it was.
// LAYOUT_SHOTS_DIR=<folder> also keeps pictures of 30 and 31.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.LAYOUT_SHOTS_DIR ?? "";
const WIDE = [[768, 1200], [1280, 1200]];
// Tall, so a pinned Done (28) is not over the line above it when the buttons are measured.
const PHONE = [[340, 1400], [360, 1400], [393, 1400]];

// A shop with its code, so a credit sale takes an invoice number. Ama has no phone (+ Add phone number); Kojo has one.
const SEEDS = { shop: `const { keepReceiptIdentity } = await import("./src/db/receiptNumber.js");
  const shopId = await openFreshShop();
  await recordCreditSale({ name: "Ama", amountPesewas: 2700, now: Date.now() - 86400000 });
  await recordCreditSale({ name: "Kojo Boateng", phone: "0244123456", amountPesewas: 2700, now: Date.now() - 86400000 });
  await keepReceiptIdentity([{ id: shopId, shopCode: "K7M2", phoneLetter: "A" }]);` };
const NO_RECEIPTS = { ...ENV, VITE_ENABLE_POS_RECEIPTS: "false" };

const MEASURE = `(() => {
  const root = document.querySelector("[data-task-column]") ?? document.querySelector("main");
  const panel = root.getBoundingClientRect();
  return {
    centre: (panel.left + panel.right) / 2,
    grid: document.querySelectorAll("[data-button-row]").length,
    overflow: document.documentElement.scrollWidth > innerWidth,
    buttons: [...root.querySelectorAll("button")].filter((b) => b.offsetParent && !b.closest("[role=dialog]")).map((b) => {
      const r = b.getBoundingClientRect();
      return { text: b.textContent.trim().replace(/ · \\d+s$/, ""), left: r.left, right: r.right, top: Math.round(r.top), width: r.width, height: r.height };
    })
  };
})()`;

// The buttons as the eye reads them: one list per line, left to right.
function rows(buttons) {
  const lines = [];
  for (const button of [...buttons].sort((a, b) => a.top - b.top || a.left - b.left)) {
    const line = lines.at(-1);
    if (line && Math.abs(line[0].top - button.top) <= 2) line.push(button);
    else lines.push([button]);
  }
  return lines;
}
const names = (lines) => lines.map((line) => line.map((button) => button.text));

const FLOWS = {
  "31": async (app) => {
    await app.steps(["sell:amount", "^5$", "^Owe$", "^Ama$|^AAma", "^Next", "^In 1 week$", "^Save · "]);
    await app.shows("See Ama’s details");
  },
  "30": async (app) => {
    await app.steps(["sell:amount", "^8$", "^Next · ", "^Split payment$", "^Next$", "Edit Cash amount"]);
    await waitFor(() => app.evaluate(`(() => { const input = document.querySelector("[role=dialog] input, main input"); if (!input) return false; input.focus(); input.select(); return true; })()`), "the part editor");
    await app.type("3.00");
    await app.steps(["^Save$", "^Owe$", "Kojo Boateng", "^Next", "^Save · ", "^Done$"]);
    await app.shows("New sale$");
  },
  "28": async (app, width) => {
    // On wide Owed is a list with the person's pane beside it; Collect is in the pane.
    await app.steps(width < 768 ? ["^Owed$", "^Collect from Ama", "^Received$"] : ["^Owed$", "^A?Ama", "^Collect( from|$)", "^Received$"]);
    await app.shows("See Ama’s details");
  }
};

async function open(app, screen, width, height) {
  await app.open("shop", width, height);
  await FLOWS[screen](app, width);
  await sleep(500);
  return app.evaluate(MEASURE);
}

async function shoot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

function assertGrid(m, at) {
  assert.equal(m.overflow, false, `${at}: nothing overflows`);
  const width = m.buttons[0].width;
  for (const line of rows(m.buttons)) {
    const said = `${at}: ${line.map((b) => `${b.text} ${b.width.toFixed(1)}`).join(" | ")}`;
    for (const b of line) {
      assert.ok(Math.abs(b.width - width) <= 0.5, `${said}: one width for every button (${width})`);
      assert.ok(b.width >= 159.5 && b.width <= 240.5 && b.height >= 47.5, `${said}: 160px to 240px, 48px or more`);
    }
    const centre = (line[0].left + line.at(-1).right) / 2;
    assert.ok(Math.abs(centre - m.centre) <= 2, `${said}: centred (${centre} against ${m.centre})`);
    if (line.some((b) => b.text === "Invoice")) assert.ok(line.length > 1, `${said}: Invoice is never alone`);
  }
}

test("30, 31 and 28 on wide: one column width, every row centred, Done left of New sale", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDE) {
      let m = await open(app, "31", width, height);
      assertGrid(m, `31 at ${width}`);
      assert.deepEqual(names(rows(m.buttons)), [["Send receipt", "Copy receipt", "Invoice"], ["+ Add phone number", "See Ama’s details"], ["Done"]], `31 at ${width}`);
      if (width === 1280) await shoot(app, "31-1280");

      m = await open(app, "30", width, height);
      assertGrid(m, `30 at ${width}`);
      assert.deepEqual(names(rows(m.buttons)).filter((line) => line.join() !== "Undo"), [["Send receipt", "Copy receipt", "Invoice"], ["Done", "New sale"]], `30 at ${width}`);
      if (width === 1280) await shoot(app, "30-1280");

      m = await open(app, "28", width, height);
      assertGrid(m, `28 at ${width}`);
      assert.deepEqual(rows(m.buttons).map((line) => line.length), [1, 2, 2, 1], `28 at ${width}: ${JSON.stringify(names(rows(m.buttons)))}`);
    }
  });
});

test("30 and 31 on wide without the receipts flag: Invoice still shares its row", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: NO_RECEIPTS }, async (app) => {
    let m = await open(app, "31", 1280, 1200);
    assertGrid(m, "31 without receipts");
    assert.deepEqual(names(rows(m.buttons)), [["Invoice", "See Ama’s details"], ["Done"]]);
    m = await open(app, "30", 1280, 1200);
    assertGrid(m, "30 without receipts");
    assert.deepEqual(names(rows(m.buttons)).filter((line) => line.join() !== "Undo"), [["Invoice", "Done", "New sale"]]);
  });
});

test("30, 31 and 28 on the phone: the stack as it was, full width, one above the other (340, 360, 393)", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of PHONE) {
      for (const screen of ["31", "30", "28"]) {
        const at = `${screen} at ${width}`;
        const m = await open(app, screen, width, height);
        assert.equal(m.grid, 0, `${at}: no grid on the phone`);
        assert.equal(m.overflow, false, `${at}: nothing overflows`);
        const full = Math.max(...m.buttons.map((b) => b.width));
        assert.ok(full > 240.5, `${at}: full width is ${full}`);
        for (const line of rows(m.buttons)) {
          // 30 keeps its one row of two equal columns (rules_global.visual_system point 8).
          if (screen === "30" && line.length === 2) {
            assert.deepEqual(line.map((b) => b.text), ["Copy receipt", "Done"], at);
            assert.ok(Math.abs(line[0].width - line[1].width) <= 0.5, `${at}: two equal columns`);
            continue;
          }
          assert.equal(line.length, 1, `${at}: one above the other (${line.map((b) => b.text).join(" | ")})`);
          assert.ok(Math.abs(line[0].width - full) <= 0.5, `${at}: "${line[0].text}" is full width (${line[0].width} of ${full})`);
        }
        if (width === 340 && screen !== "28") await shoot(app, `${screen}-340`);
      }
    }
  });
});
