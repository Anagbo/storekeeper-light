import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { CARD_BUTTON } from "./helpers/cardButtons.js";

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
  await recordDebtPayment({ debtId: yaw.debtId, amountPesewas: 1000, paymentMethod: "cash" });`,
// RECEIPT PAIR ON WIDE: Abena has two open debts (no Correct balance), Esi one, Kwame one and no phone number.
pairs: `const { recordDebtPayment } = await import("./src/db/debts.js");
  await openFreshShop();
  const day = 86400000;
  for (const [name, phone] of [["Abena", "0209876543"], ["Esi", "0241234567"], ["Kwame", ""]]) {
    const sale = await recordCreditSale({ name, phone, amountPesewas: 9000, dueDate: "2099-01-01", now: Date.now() - day * 3 });
    if (name === "Abena") {
      const at = Date.now() - day * 2;
      const first = await db.debts.get(sale.debtId);
      await db.debts.add({ ...first, id: "second-debt", amountPesewas: 3000, createdAt: at, updatedAt: at });
      await db.transactions.add({ id: "second-debt-record", customerId: sale.customerId, debtId: "second-debt", type: "manual_debt", signedAmountPesewas: 3000, amountPesewas: 3000, createdAt: at, updatedAt: at });
    }
    await recordDebtPayment({ debtId: sale.debtId, amountPesewas: 1000, paymentMethod: "cash" });
  }` };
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

// 28's two receipt buttons: how many lines of text each label takes as drawn.
const COUNTDOWN = `[...document.querySelectorAll("[data-receipt-pair] button")].map((button) => {
  const range = document.createRange();
  const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
  const middles = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) if (r.width > 0 && !middles.some((m) => Math.abs(m - (r.top + r.bottom) / 2) < 8)) middles.push((r.top + r.bottom) / 2);
  }
  return { text: button.textContent.trim(), lines: middles.length, fits: button.scrollWidth <= button.clientWidth + 0.5, width: button.getBoundingClientRect().width, height: button.getBoundingClientRect().height };
})`;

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
  "31phone": async (app) => {
    await app.steps(["sell:amount", "^5$", "^Owe$", "Kojo Boateng", "^Next", "^In 1 week$", "^Save · "]);
    await app.shows("See Kojo Boateng’s details");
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
  // A cash sale (no Invoice): on wide 30 opens after it, on the phone its Details view from the strip on Sell.
  "cash": async (app, width) => {
    await app.steps(["sell:amount", "^5$", "^Done", ...(width < 768 ? ["^Details$"] : [])]);
    await app.shows("Copy receipt");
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
  "29page": (app) => personPage(app, "Esi", "^E?Esi"),
  "43page": (app) => personPage(app, "Yaw", "^Y?Yaw"),
  // The people of RECEIPT PAIR ON WIDE (seed "pairs").
  "Abena": (app) => personPane(app, "^A?Abena"),
  "Kwame": (app) => personPane(app, "^K?Kwame"),
  "Esi": (app) => personPane(app, "^E?Esi"),
  "Abenapage": (app) => personPage(app, "Abena", "^A?Abena"),
  "Kwamepage": (app) => personPage(app, "Kwame", "^K?Kwame"),
  "Esipage": (app) => personPage(app, "Esi", "^E?Esi")
};

async function personPane(app, row) {
  await app.steps(["^Owed$", row]);
  await app.shows("Get signature");
}

// Part of the balance is collected, so the person still owes and every button of the page is there.
async function personPage(app, name, row) {
  await app.steps(["^Owed$", row, "^Collect( from|$)"]);
  await app.steps(["^Pay part$", "^1$", "^0$", "^Received$", `^See ${name}`]);
  await app.shows("Get signature");
}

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

// PDF RECEIPT BUTTON (26 Dec 2026): four columns of 160px do not fit the panel, so two rows of two.
const FOUR_RECEIPT_BUTTONS = [["Send receipt", "Copy receipt"], ["PDF receipt", "Invoice"]];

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

// WIDE PERSON GRID (wiring 29 and 43, 25 Dec 2026): every action button of the person, in DOM order (the focus
// order), in the pane or on the page. The page's Back and the header card's Edit contact are not among them.
const PERSON = `(() => {
  const root = document.querySelector("[data-debtor-pane]") ?? document.querySelector("[data-row=debtor-actions]").parentElement;
  const style = getComputedStyle(root);
  const box = root.getBoundingClientRect();
  const left = box.left + parseFloat(style.paddingLeft);
  const right = box.right - parseFloat(style.paddingRight);
  return {
    left, right, centre: (left + right) / 2,
    overflow: document.documentElement.scrollWidth > innerWidth,
    buttons: [...root.querySelectorAll("button, a[href^='tel:']")]
      .filter((b) => b.offsetParent && !b.matches("${CARD_BUTTON}") && !b.closest("[role=dialog], [data-row=debtor-header]") && b.textContent.trim())
      .map((b) => {
        const r = b.getBoundingClientRect();
        return { text: b.textContent.trim(), left: r.left, right: r.right, top: Math.round(r.top), width: r.width, height: r.height,
          fits: b.scrollWidth <= b.clientWidth + 0.5, cls: b.className.trim().replace(/\\s+/g, " ") };
      })
  };
})()`;

const receipt = "Receipt for ₵10.00 payment";
const CARD = ["Get signature", "Invoice"];
// The pane at two columns, the page at three, and the phone's order (the pane below two columns adds Edit contact).
const PANE_ROWS = (reminder, name) => [["Collect", reminder], ["Call", "Edit contact"], ["Correct balance", `Show ${name} the record`], [receipt, "Copy receipt"], ["+ Add to debt"], CARD];
const PAGE_ROWS = (reminder, name) => [["Collect", reminder, "Call"], [`Show ${name} the record`, "Correct balance", "+ Add to debt"], [receipt, "Copy receipt"], CARD, ["Done"]];
const STACK = (late, name, pane) => [
  ...(late ? [["Send reminder on WhatsApp"], ["Collect", "Call"]] : [["Collect", "Reminder", "Call"]]),
  ...[`Show ${name} the record`, receipt, "Copy receipt", ...(pane ? ["Edit contact"] : []), "Correct balance", "+ Add to debt", ...CARD, ...(pane ? [] : ["Done"])].map((text) => [text])
];
const PEOPLE = [
  { screen: "29", name: "Esi", reminder: "Reminder", late: false },
  { screen: "43", name: "Yaw", reminder: "Send reminder on WhatsApp", late: true }
];

function assertOrder(m, expected, at) {
  const lines = names(rows(m.buttons));
  assert.deepEqual(lines, expected, `${at}: the order from the top`);
  assert.deepEqual(m.buttons.map((b) => b.text), lines.flat(), `${at}: the focus order follows the visual order`);
  assert.equal(m.overflow, false, `${at}: nothing overflows`);
  for (const b of m.buttons) assert.ok(b.fits && b.height >= 47.5, `${at}: "${b.text}" fits its button, 48px or more (${b.height})`);
}

// One column width for every button, every row centred.
function assertColumns(m, at) {
  const width = m.buttons[0].width;
  for (const line of rows(m.buttons)) {
    const said = `${at}: ${line.map((b) => `${b.text} ${b.width.toFixed(1)}`).join(" | ")}`;
    for (const b of line) {
      assert.ok(Math.abs(b.width - width) <= 0.5, `${said}: one width for every button (${width})`);
      assert.ok(b.width >= 159.5 && b.width <= 240.5, `${said}: 160px to 240px`);
    }
    const centre = (line[0].left + line.at(-1).right) / 2;
    assert.ok(Math.abs(centre - m.centre) <= 2, `${said}: centred (${centre} against ${m.centre})`);
  }
}

test("29 and 43 on wide, the pane with two columns (1280, 1024): one column width, every row centred, the contract's order", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[1280, 1500], [1024, 1500]]) {
      for (const { screen, name, reminder } of PEOPLE) {
        const at = `${screen} pane at ${width}`;
        await open(app, screen, width, height, "people");
        await shoot(app, `fix3-${screen}-${width}`);
        const m = await app.evaluate(PERSON);
        assertOrder(m, PANE_ROWS(reminder, name), at);
        assertColumns(m, at);
      }
    }
  });
});

test("29 and 43 on wide, the pane too narrow for two columns (768): the phone's arrangement, the pane's width", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const { screen, name, late } of PEOPLE) {
      const at = `${screen} pane at 768`;
      await open(app, screen, 768, 1600, "people");
      await shoot(app, `fix3-${screen}-768`);
      const m = await app.evaluate(PERSON);
      assertOrder(m, STACK(late, name, true), at);
      const pane = m.right - m.left;
      const inCard = m.buttons.filter((b) => CARD.includes(b.text));
      assert.ok(Math.abs(inCard[0].width - inCard[1].width) <= 0.5 && inCard[0].width > 240.5, `${at}: the card's buttons are the card's width (${inCard.map((b) => b.width)})`);
      for (const line of rows(m.buttons.filter((b) => !CARD.includes(b.text)))) {
        const said = `${at}: ${line.map((b) => `${b.text} ${b.width.toFixed(1)}`).join(" | ")} in ${pane.toFixed(1)}`;
        assert.ok(Math.abs(line[0].left - m.left) <= 0.5 && Math.abs(line.at(-1).right - m.right) <= 0.5, `${said}: the pane's width`);
        for (const b of line) assert.ok(Math.abs(b.width - line[0].width) <= 0.5, `${said}: equal columns`);
      }
    }
  });
});

test("29 and 43 as a page on wide (768, 1280): three equal columns, then Done, one width, centred", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [768, 1280]) {
      for (const { screen, name, reminder } of PEOPLE) {
        const at = `${screen} page at ${width}`;
        await open(app, `${screen}page`, width, 1700, "people");
        if (width === 1280) await shoot(app, `fix3-${screen}-page-${width}`);
        const m = await app.evaluate(PERSON);
        assertOrder(m, PAGE_ROWS(reminder, name), at);
        assertColumns(m, at);
      }
    }
  });
});

// RECEIPT PAIR ON WIDE (wiring 29 and 43, 26 Dec 2026): the receipt and Copy receipt are one row, always a new one. The
// row before may end with an empty cell: its last button is then alone, centred. Only the grid's buttons are read here.
const PAIR = [receipt, "Copy receipt"];
const PAIR_CASES = [
  { name: "Abena", say: "two open debts, no Correct balance",
    pane: [["Collect", "Reminder"], ["Call", "Edit contact"], ["Show Abena the record"], PAIR, ["+ Add to debt"]],
    page: [["Collect", "Reminder", "Call"], ["Show Abena the record", "+ Add to debt"], PAIR] },
  { name: "Esi", say: "one debt",
    pane: PANE_ROWS("Reminder", "Esi").slice(0, 5),
    page: PAGE_ROWS("Reminder", "Esi").slice(0, 3) },
  { name: "Kwame", say: "no phone number",
    pane: [["Collect", "Reminder"], ["Edit contact", "Correct balance"], ["Show Kwame the record"], PAIR, ["+ Add to debt"]],
    page: PAGE_ROWS("Reminder", "Kwame").slice(0, 3) }
];

test("29 on wide (1280, 1024), pane and page: the receipt and Copy receipt are one row of their own, whatever is missing before them", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [1280, 1024]) {
      for (const { name, say, pane, page } of PAIR_CASES) {
        for (const [where, expected] of [["pane", pane], ["page", page]]) {
          const at = `${name} (${say}), ${where} at ${width}`;
          await open(app, where === "page" ? `${name}page` : name, width, 1500, "pairs");
          if (name === "Abena" && width === 1280) await shoot(app, where === "page" ? "fix4-29-page-1280" : "fix4-29-1280");
          const m = await app.evaluate(PERSON);
          const grid = { ...m, buttons: m.buttons.slice(0, expected.flat().length) };
          assertOrder(grid, expected, at);
          assertColumns(grid, at);
        }
      }
    }
  });
});

// The phone is not changed by the wide grid. With LAYOUT_SHOTS_DIR every button's box and classes are written out,
// to compare a run before a change with a run after it.
test("29 and 43 on the phone (340, 360, 393): the actions in one row, every other button full width, in the phone's order", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 1900], [360, 1900], [393, 1900]]) {
      for (const { screen, name, late } of PEOPLE) {
        const at = `${screen} at ${width}`;
        await open(app, screen, width, height, "people");
        if (width === 340) await shoot(app, `fix3-${screen}-${width}`);
        const m = await app.evaluate(PERSON);
        if (SHOTS) writeFileSync(join(SHOTS, `phone-${screen}-${width}.json`), JSON.stringify(m, null, 1));
        assertOrder(m, STACK(late, name, false), at);
        for (const line of rows(m.buttons)) {
          if (line.length === 1) assert.ok(line[0].width > 240.5, `${at}: "${line[0].text}" is full width (${line[0].width})`);
          else for (const b of line) assert.ok(Math.abs(b.width - line[0].width) <= 0.5, `${at}: equal columns`);
        }
      }
    }
  });
});

test("30, 31 and 28 on wide: one column width, every row centred, Done left of New sale", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDE) {
      let m = await open(app, "31", width, height);
      assertGrid(m, `31 at ${width}`);
      assert.deepEqual(names(rows(m.buttons)), [...FOUR_RECEIPT_BUTTONS, ["+ Add phone number", "See Ama’s details"], ["Done"]], `31 at ${width}`);
      if (width === 1280) {
        await shoot(app, "fix3-31-1280");
        assertAddGroup(await app.evaluate(ADD_GROUP), "31 at 1280");
      }

      m = await open(app, "30", width, height);
      assertGrid(m, `30 at ${width}`);
      assert.deepEqual(names(rows(m.buttons)).filter((line) => line.join() !== "Undo"), [...FOUR_RECEIPT_BUTTONS, ["Done", "New sale"]], `30 at ${width}`);
      if (width === 1280) await shoot(app, "fix3-30-1280");

      m = await open(app, "saved", width, height);
      if (width === 1280) await shoot(app, "fix3-saved-1280");
      assertGrid(m, `Add debt saved at ${width}`);
      assert.deepEqual(names(rows(m.buttons)), [["Send receipt", "Copy receipt"], ["+ Add phone number", "See Ama’s details"], ["Done"]], `Add debt saved at ${width}`);

      m = await open(app, "28", width, height);
      if (width === 1280) await shoot(app, "fix3-28-1280");
      // COUNTDOWN LABELS ON WIDE 28: one line each. Copy receipt has a fixed height, so the lines are counted too.
      for (const button of await app.evaluate(COUNTDOWN)) {
        assert.match(button.text, / · \d+s$/, `28 at ${width}: the countdown is running`);
        assert.ok(button.lines === 1 && button.fits && button.height < 70, `28 at ${width}: "${button.text}" on one line (${JSON.stringify(button)})`);
      }
      assertGrid(m, `28 at ${width}`);
      assert.deepEqual(rows(m.buttons).map((line) => line.length), [1, 3, 2, 1], `28 at ${width}: ${JSON.stringify(names(rows(m.buttons)))}`);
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

// PHONE STACK ON 30 and INVOICE ORDER ON 31 (25 Dec 2026), PDF RECEIPT BUTTON (26 Dec 2026): the order from the top.
const PHONE_ORDER = {
  "31": ["Send receipt", "Copy receipt", "PDF receipt", "Invoice", "+ Add phone number", "See Ama’s details", "Done"],
  "30": ["Send receipt", "Copy receipt", "PDF receipt", "Invoice", "Done", "New sale"],
  "28": ["WhatsApp", "Copy receipt", "PDF receipt", "+ Add phone number", "See Ama’s details", "Done"],
  "cash": ["Send receipt", "Copy receipt", "PDF receipt", "Done"]
};

// PDF RECEIPT BUTTON on 30, its Details view, 31 and 28 (rules_global.pdf_receipt), and the Receipt sheet it opens.
const PDF_ROWS = { "31": FOUR_RECEIPT_BUTTONS, "30": FOUR_RECEIPT_BUTTONS, "28": [["WhatsApp", "Copy receipt", "PDF receipt"]], "cash": [["Send receipt", "Copy receipt", "PDF receipt"]] };
const SHEET = `(() => {
  const share = document.querySelector("[data-receipt-share]");
  if (!share || share.disabled) return null;
  const box = document.querySelector("[data-receipt-sheet] [role=dialog]");
  const s = share.getBoundingClientRect();
  return { title: box.querySelector("h1, h2").textContent.trim(), overflow: box.scrollWidth > box.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth, width: s.width, height: s.height,
    onTop: share.contains(document.elementFromPoint(s.left + s.width / 2, s.top + s.height / 2)), alerts: box.querySelectorAll("[role=alert]").length };
})()`;
// Where a button ends, before and after scrolling to the end.
const ENDS = (label) => `(() => {
  const area = document.querySelector("[data-page-area]");
  const button = [...document.querySelectorAll("main button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)});
  const at = () => { const r = button.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
  area.scrollTop = 0;
  const first = at();
  area.scrollTop = area.scrollHeight;
  const end = at();
  return { screen: innerHeight, first, end, scrolled: area.scrollTop };
})()`;

test("PDF receipt on 30, Details, 31 and 28 (340, 1280): 56px, full width on the phone, the grid on wide; its sheet", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 1200], [1280, 1000]]) {
      for (const screen of ["30", "cash", "31", "28"]) {
        const at = `${screen} at ${width}`;
        const m = await open(app, screen, width, height);
        await shoot(app, `pdfreceipt-${screen}-${width}`);
        assert.equal(m.overflow, false, `${at}: nothing overflows`);
        const pdf = m.buttons.filter((b) => b.text === "PDF receipt");
        assert.equal(pdf.length, 1, `${at}: one PDF receipt`);
        assert.ok(pdf[0].height >= 55.5 && pdf[0].height <= 60.5, `${at}: 56px (${pdf[0].height})`);
        if (width === 340) {
          assert.deepEqual(m.buttons.filter((b) => b.text !== "Undo").sort((a, b) => a.top - b.top).map((b) => b.text), PHONE_ORDER[screen], at);
          assert.ok(Math.abs(pdf[0].width - Math.max(...m.buttons.map((b) => b.width))) <= 0.5 && pdf[0].width > 240.5, `${at}: full width (${pdf[0].width})`);
        } else {
          // Undo of a cash sale on wide 30 is as wide as the panel today (not a part of this rule).
          assertGrid({ ...m, buttons: m.buttons.filter((b) => screen !== "cash" || b.text !== "Undo") }, at);
          assert.deepEqual(names(rows(m.buttons)).filter((line) => line.some((text) => /receipt|Invoice/i.test(text))), PDF_ROWS[screen], at);
        }
        if (screen !== "30") continue;
        await app.steps(["^PDF receipt$"]);
        const sheet = await waitFor(() => app.evaluate(SHEET), `${at}: the file is made`);
        await shoot(app, `pdfreceipt-sheet-${width}`);
        assert.deepEqual([sheet.title, sheet.overflow, sheet.onTop, sheet.alerts], ["Receipt", false, true, 0], `${at}: the sheet`);
        assert.ok(sheet.height >= 55.5 && sheet.width >= 159.5 && sheet.width <= 240.5, `${at}: Share ${sheet.width} by ${sheet.height}`);
      }
    }
  });
});

// PINNED PRIMARY BUTTON ON PHONES (26 Dec 2026): New sale on 30 and Done on 31 stand in the bar of Done on 28.
// The button before and after scrolling, the last button that scrolls, and the bar's look.
const PINNED = `(() => {
  const area = document.querySelector("[data-page-area]");
  const bar = document.querySelector("main [data-bottom-row]");
  const primary = bar.querySelector("button");
  const onTop = (el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); };
  const at = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, onTop: onTop(el) }; };
  area.scrollTop = 0;
  const first = at(primary);
  const s = getComputedStyle(bar);
  const look = [s.position, s.bottom, s.backgroundColor, s.borderTopWidth, s.borderTopColor, s.paddingTop, s.paddingBottom, s.paddingLeft, bar.getBoundingClientRect().left, bar.getBoundingClientRect().width].join(" ");
  area.scrollTop = area.scrollHeight;
  const others = [...document.querySelectorAll("main button")].filter((b) => b.offsetParent && !bar.contains(b));
  const last = others.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
  const result = { screen: innerHeight, label: primary.textContent.trim(), first, end: at(primary), last: { text: last.textContent.trim(), ...at(last) }, barTop: bar.getBoundingClientRect().top,
    offline: !!document.querySelector("[data-receipt-offline]"), overflow: document.documentElement.scrollWidth > innerWidth, scrolled: area.scrollTop, look };
  area.scrollTop = 0;
  return result;
})()`;
// The Details view of an earlier sale has no New sale and no bar: Done is where the page ends.
const NO_BAR = `document.querySelector("main [data-bottom-row]") === null && ![...document.querySelectorAll("main button")].some((b) => b.textContent.trim() === "New sale")`;
const offline = (app, on) => app.send("Network.emulateNetworkConditions", { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
const PINNED_CASES = [["28", "28", "Done"], ["30", "30", "New sale"], ["30 offline", "30", "New sale"], ["31 no phone", "31", "Done"], ["31 with a phone", "31phone", "Done"]];

test("small phones (340x667, 360x667, 360x740): New sale on 30 and Done on 31 are pinned like Done on 28", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const found = {};
    await app.send("Network.enable");
    for (const [width, height] of [[340, 667], [360, 667], [360, 740]]) {
      const looks = new Set();
      for (const [name, screen, label] of PINNED_CASES) {
        const at = `${name} at ${width}x${height}`;
        const m = await open(app, screen, width, height);
        if (name === "30 offline") {
          await offline(app, true);
          await sleep(400);
        }
        if (screen === "30") assert.deepEqual(m.buttons.map((b) => b.text).filter((text) => text !== "Undo"), PHONE_ORDER["30"], `${at}: part owed, all five buttons`);
        const fileName = `pdffix-${name.replaceAll(" ", "-")}-${width}x${height}`;
        await shoot(app, fileName);
        const pinned = found[at] = await app.evaluate(PINNED);
        const said = `${at}: ${JSON.stringify(pinned)}`;
        assert.equal(pinned.label, label, said);
        assert.equal(pinned.overflow, false, said);
        assert.equal(pinned.offline, name === "30 offline", said);
        for (const spot of [pinned.first, pinned.end]) assert.ok(spot.onTop && spot.top >= 0 && spot.bottom <= pinned.screen + 0.5, `${said}: the button is fully on the screen`);
        assert.ok(pinned.last.onTop && pinned.last.bottom <= pinned.barTop + 0.5, `${said}: the last button that scrolls is above the bar`);
        looks.add(pinned.look);
        if (name === "30 offline") await offline(app, false);
      }
      assert.equal(looks.size, 1, `${width}x${height}: one bar on 28, 30 and 31: ${[...looks]}`);
      for (const down of [false, true]) {
        await open(app, "cash", width, height);
        await offline(app, down);
        await sleep(400);
        assert.equal(await app.evaluate(NO_BAR), true, `30 Details at ${width}x${height}: no New sale, no bar`);
        const done = found[`30 Details${down ? " offline" : ""} at ${width}x${height}`] = await app.evaluate(ENDS("Done"));
        assert.ok(done.end.top >= 0 && done.end.bottom <= done.screen + 0.5, `30 Details at ${width}x${height}: Done is reached ${JSON.stringify(done)}`);
        await shoot(app, `pdffix-30-details${down ? "-offline" : ""}-${width}x${height}`);
        await offline(app, false);
      }
    }
    // Wide layouts do not change: no bar.
    for (const screen of ["30", "31"]) {
      await open(app, screen, 1280, 1000);
      await shoot(app, `pdffix-${screen}-1280`);
      assert.equal(await app.evaluate(`document.querySelector("main [data-bottom-row]") === null`), true, `${screen} at 1280: no pinned bar`);
    }
    if (SHOTS) writeFileSync(join(SHOTS, "pdffix-positions.json"), JSON.stringify(found, null, 1));
  });
});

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
        if (width === 340) await shoot(app, `fix3-${screen}-340`);
        for (const line of rows(m.buttons)) {
          assert.equal(line.length, 1, `${at}: one above the other (${line.map((b) => b.text).join(" | ")})`);
          assert.ok(Math.abs(line[0].width - full) <= 0.5, `${at}: "${line[0].text}" is full width (${line[0].width} of ${full})`);
        }
        if (PHONE_ORDER[screen]) assert.deepEqual(m.buttons.filter((b) => b.text !== "Undo").sort((a, b) => a.top - b.top).map((b) => b.text), PHONE_ORDER[screen], at);
      }
    }
  });
});
