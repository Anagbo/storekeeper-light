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
  await keepReceiptIdentity([{ id: shopId, shopCode: "K7M2", phoneLetter: "A" }]);`,
// 29 (Esi, not late) and 43 (Yaw, late), each with one unsigned credit over the signature threshold that took an
// invoice number (Get signature and Invoice on its card) and one payment (Send receipt and Copy receipt).
people: `const { keepReceiptIdentity } = await import("./src/db/receiptNumber.js");
  const { recordDebtPayment } = await import("./src/db/debts.js");
  const shopId = await openFreshShop();
  await keepReceiptIdentity([{ id: shopId, shopCode: "K7M2", phoneLetter: "A" }]);
  const esi = await recordCreditSale({ name: "Esi", phone: "0241234567", amountPesewas: 9000, dueDate: "2099-01-01", now: Date.now() - 86400000 * 2 });
  await recordDebtPayment({ debtId: esi.debtId, amountPesewas: 1000, paymentMethod: "cash" });
  const yaw = await recordCreditSale({ name: "Yaw", phone: "0244123456", amountPesewas: 9000, dueDate: "2026-01-02", now: Date.now() - 86400000 * 30 });
  await recordDebtPayment({ debtId: yaw.debtId, amountPesewas: 1000, paymentMethod: "cash" });` };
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
  },
  // The Saved screen of Add debt (ManualDebtSaved).
  "saved": async (app) => {
    await app.steps(["^Owed$", "Add debt$", "^Ama$|^AAma", "^Next", "^1$", "^0$", "type:Rice", "^Next", "^In 1 week$", "^Save · "]);
    await app.shows("See Ama’s details");
  },
  "29": async (app) => {
    await app.steps(["^Owed$", "^E?Esi"]);
    await app.shows("Get signature");
  },
  "43": async (app) => {
    await app.steps(["^Owed$", "^Y?Yaw"]);
    await app.shows("Get signature");
  },
  // Wide only: the person as a page of its own, reached from 28's See {Name}'s details.
  "29page": async (app) => {
    await app.steps(["^Owed$", "^E?Esi", "^Collect( from|$)", "^Received$", "^See Esi"]);
    await app.shows("Get signature");
  }
};

async function open(app, screen, width, height, seed = "shop") {
  await app.open(seed, width, height);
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

// The "+" and the words of + Add phone number as drawn: one box per line of text inside the button.
const ADD_GROUP = `(() => {
  const button = document.querySelector("[data-add-phone-whatsapp]");
  const box = button.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(button);
  const lines = [];
  for (const r of [...range.getClientRects()].filter((r) => r.width > 0).sort((a, b) => a.top - b.top)) {
    const line = lines.find((l) => Math.abs(l.middle - (r.top + r.bottom) / 2) < 8);
    if (line) { line.left = Math.min(line.left, r.left); line.right = Math.max(line.right, r.right); }
    else lines.push({ middle: (r.top + r.bottom) / 2, left: r.left, right: r.right });
  }
  const plus = button.querySelector("[aria-hidden=true]").getBoundingClientRect();
  return { centre: (box.left + box.right) / 2, plusInset: plus.left - box.left, lines };
})()`;

function assertAddGroup(group, at) {
  assert.ok(group.lines.length >= 2, `${at}: the label wraps in its column (${group.lines.length} line)`);
  for (const line of group.lines) {
    assert.ok(Math.abs((line.left + line.right) / 2 - group.centre) <= 3, `${at}: every line is centred (${JSON.stringify(group)})`);
  }
  assert.ok(group.plusInset > 24, `${at}: the + is not at the button's left edge (${group.plusInset}px)`);
}

// 29 and 43: the person's receipt pair and the card's two buttons, and every button of the page for the message.
const PERSON = `(() => {
  const shown = [...document.querySelectorAll("button")].filter((b) => b.offsetParent);
  const said = (words) => shown.find((b) => b.textContent.trim() === words);
  const box = (b) => { if (!b) return null; const r = b.getBoundingClientRect(); return { left: r.left, right: r.right, top: Math.round(r.top), width: r.width, height: r.height }; };
  return {
    overflow: document.documentElement.scrollWidth > innerWidth,
    send: box(document.querySelector("[data-balance-receipt]")),
    copy: box(said("Copy receipt")),
    signature: box(said("Get signature")),
    invoice: box(document.querySelector("[data-invoice-button]"))
  };
})()`;
const PERSON_BUTTONS = ["send", "copy", "signature", "invoice"];

test("29 and 43: Send receipt, Copy receipt, Get signature and Invoice are one width on wide (768, 1280, pane and page); the phone is full width (340)", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const found = [];
    for (const [width, height, screens] of [[340, 1900, ["29", "43"]], [768, 1400, ["29", "43"]], [1280, 1200, ["29", "43", "29page"]]]) {
      for (const screen of screens) {
        await open(app, screen, width, height, "people");
        await shoot(app, `fix2-${screen}-${width}`);
        found.push({ at: `${screen} at ${width}`, width, m: await app.evaluate(PERSON) });
      }
    }
    for (const { at, width, m } of found) {
      const said = `${at}: ${JSON.stringify(m)}`;
      assert.equal(m.overflow, false, `${at}: nothing overflows`);
      for (const name of PERSON_BUTTONS) assert.ok(m[name] && m[name].height >= 47.5, `${said}: ${name} is there, 48px or more`);
      if (width < 768) {
        for (const name of PERSON_BUTTONS) assert.ok(m[name].width > 240.5, `${said}: ${name} is full width on the phone`);
        continue;
      }
      for (const name of PERSON_BUTTONS) {
        assert.ok(Math.abs(m[name].width - m.send.width) <= 0.5, `${said}: ${name} has the one width`);
        assert.ok(m[name].width >= 159.5 && m[name].width <= 240.5, `${said}: ${name} is 160px to 240px`);
      }
    }
  });
});

test("30, 31 and 28 on wide: one column width, every row centred, Done left of New sale", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDE) {
      let m = await open(app, "31", width, height);
      assertGrid(m, `31 at ${width}`);
      assert.deepEqual(names(rows(m.buttons)), [["Send receipt", "Copy receipt", "Invoice"], ["+ Add phone number", "See Ama’s details"], ["Done"]], `31 at ${width}`);
      if (width === 1280) {
        await shoot(app, "fix2-31-1280");
        assertAddGroup(await app.evaluate(ADD_GROUP), "31 at 1280");
      }

      m = await open(app, "30", width, height);
      assertGrid(m, `30 at ${width}`);
      assert.deepEqual(names(rows(m.buttons)).filter((line) => line.join() !== "Undo"), [["Send receipt", "Copy receipt", "Invoice"], ["Done", "New sale"]], `30 at ${width}`);
      if (width === 1280) await shoot(app, "fix2-30-1280");

      m = await open(app, "saved", width, height);
      if (width === 1280) await shoot(app, "fix2-saved-1280");
      assertGrid(m, `Add debt saved at ${width}`);
      assert.deepEqual(names(rows(m.buttons)), [["Send receipt", "Copy receipt"], ["+ Add phone number", "See Ama’s details"], ["Done"]], `Add debt saved at ${width}`);

      m = await open(app, "28", width, height);
      if (width === 1280) await shoot(app, "fix2-28-1280");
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

// PHONE STACK ON 30 and INVOICE ORDER ON 31 (25 Dec 2026): the order from the top.
const PHONE_ORDER = {
  "31": ["Send receipt", "Copy receipt", "Invoice", "+ Add phone number", "See Ama’s details", "Done"],
  "30": ["Send receipt", "Copy receipt", "Invoice", "Done", "New sale"]
};

test("30, 31, 28 and Add debt saved on the phone: full width, one above the other (340, 360, 393)", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of PHONE) {
      for (const screen of ["31", "30", "28", "saved"]) {
        const at = `${screen} at ${width}`;
        const m = await open(app, screen, width, height);
        assert.equal(m.grid, 0, `${at}: no grid on the phone`);
        assert.equal(m.overflow, false, `${at}: nothing overflows`);
        const full = Math.max(...m.buttons.map((b) => b.width));
        assert.ok(full > 240.5, `${at}: full width is ${full}`);
        if (width === 340) await shoot(app, `fix2-${screen}-340`);
        for (const line of rows(m.buttons)) {
          assert.equal(line.length, 1, `${at}: one above the other (${line.map((b) => b.text).join(" | ")})`);
          assert.ok(Math.abs(line[0].width - full) <= 0.5, `${at}: "${line[0].text}" is full width (${line[0].width} of ${full})`);
        }
        if (PHONE_ORDER[screen]) assert.deepEqual(m.buttons.filter((b) => b.text !== "Undo").sort((a, b) => a.top - b.top).map((b) => b.text), PHONE_ORDER[screen], at);
      }
    }
  });
});
