import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Wide Owed detail pane (E): row 1 Collect | Reminder | Call with the icon beside the label, row 2 Edit contact,
// Correct balance and Show {Name} the record, row 3 the receipt button and Copy receipt. At 768 (rail) and
// 1024 nothing clips; the buttons of rows 2 and 3 are 240px at most, so "Receipt for GH₵12,345.00 payment" may
// take two lines and the two receipt buttons may stack.
const SEEDS = { owed: `await setPreference("posSetupCompleted", true);
  const { recordDebtPayment } = await import("./src/db/debts.js");
  const { debtId } = await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: 2000000, dueDate: new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10), now: Date.now() - 86400000 * 5 });
  await recordDebtPayment({ debtId, amountPesewas: 1234500, paymentMethod: "cash" });` };
const MEASURE = `(() => {
  const pane = document.querySelector("[data-owed-detail]");
  const r = (el) => { const b = el.getBoundingClientRect(); return { t: Math.round(b.top), l: Math.round(b.left), w: Math.round(b.width), h: Math.round(b.height), r: b.right }; };
  const lines = (el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight || 20));
  const rowOf = (sel) => pane.querySelector(sel);
  const row1 = [...pane.querySelectorAll("[data-row=debtor-actions] > *")];
  const row2 = [...pane.querySelectorAll("[data-row=debtor-secondary] > *")];
  const row3 = [...pane.querySelectorAll("[data-row=debtor-receipt] button")];
  const all = [...pane.querySelectorAll("button, a[href]")].filter((el) => el.getClientRects().length);
  const grey = [...pane.querySelectorAll("p")].find((p) => /owes/.test(p.textContent));
  return {
    pane: r(pane),
    row1: row1.map((el) => ({ ...r(el), flexDir: getComputedStyle(el).flexDirection })),
    row2: row2.map((el) => r(el)), row3: row3.map((el) => r(el)),
    overflow: all.filter((el) => el.scrollWidth > el.clientWidth + 0.5 || el.getBoundingClientRect().right > pane.getBoundingClientRect().right + 0.5).map((el) => el.textContent.trim()),
    wrapped: all.filter((el) => { const kids = [...el.querySelectorAll("span")]; return kids.some((k) => k.getBoundingClientRect().height > parseFloat(getComputedStyle(k).lineHeight || 20) * 1.5); }).map((el) => el.textContent.trim()),
    greySize: grey && getComputedStyle(grey).fontSize,
    receipt: row3[0]?.textContent.trim(),
  };
})()`;

// Rows 2 and 3 are one width: the pane's inner width up to 240px (screen 32, wide rule).
const WIDTHS = `(() => {
  const row = document.querySelector("[data-owed-detail] [data-row=debtor-secondary]");
  return {
    inner: row.getBoundingClientRect().width,
    widths: [...document.querySelectorAll("[data-owed-detail] :is([data-row=debtor-secondary], [data-row=debtor-receipt]) button")].map((el) => el.getBoundingClientRect().width)
  };
})()`;

test("wide Owed pane: every button under the actions is min(pane, 240px) wide at 768, 1280 and 1900", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[768, 1024], [1280, 800], [1900, 1000]]) {
      await app.open("owed", width, height);
      await app.steps(["^Owed$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-owed-detail] [data-row=debtor-receipt]")`), `${width}: the pane with a receipt`);
      await sleep(300);
      const { inner, widths } = await app.evaluate(WIDTHS);
      assert.equal(widths.length, 5, `${width}: Edit contact, Correct balance, the record, receipt, Copy receipt`);
      const wanted = Math.min(inner, 240);
      assert.ok(widths.every((w) => Math.abs(w - wanted) <= 1), `${width}: all ${wanted}px (${widths.map(Math.round).join(", ")})`);
    }
  });
});

// The receipt button looks like Copy receipt and the record button (8 Dec 2026): dark outline and text,
// one font size and height; its long label may take two lines, never cut.
const LOOKS = `(() => [document.querySelector("[data-balance-receipt]"), [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Copy receipt"), document.querySelector("[data-show-record]")].map((el) => {
  const cs = getComputedStyle(el);
  const range = document.createRange();
  range.selectNodeContents(el.querySelector("span:last-of-type"));
  return {
    look: [el.dataset.look, cs.borderTopColor, cs.borderTopWidth, cs.color, cs.fontSize, cs.fontWeight].join(" "),
    height: el.getBoundingClientRect().height,
    width: el.getBoundingClientRect().width,
    cut: el.scrollWidth > el.clientWidth + 0.5 || el.scrollHeight > el.clientHeight + 0.5,
    lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size
  };
}))()`;

test("the receipt button looks like the other outlined buttons, on the phone and in the pane", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [390, 844], [768, 1024], [1280, 800]]) {
      await app.open("owed", width, height);
      await app.steps(width < 768 ? ["^Owed$", "Ama Boateng"] : ["^Owed$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-balance-receipt]")`), `${width}: the receipt button`);
      await sleep(300);
      const [receipt, copy, record] = await app.evaluate(LOOKS);
      assert.match(receipt.look, /^other /, `${width}: the shared other button`);
      assert.deepEqual([copy.look, record.look], [receipt.look, receipt.look], `${width}: one look`);
      assert.ok([copy, record].every((b) => Math.abs(b.height - receipt.height) <= 1 && Math.abs(b.width - receipt.width) <= 1), `${width}: one size (${[receipt, copy, record].map((b) => `${b.width}x${b.height}`).join(", ")})`);
      assert.ok(receipt.height >= 48, `${width}: 48px or taller`);
      assert.ok(!receipt.cut && receipt.lines <= 2, `${width}: two lines at most, nothing cut (${receipt.lines})`);
    }
  });
});

test("wide Owed pane: grouped rows, nothing wraps or clips at 768 and 1024", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[768, 1024], [1024, 768], [1280, 800]]) {
      const at = `${width}x${height}`;
      await app.open("owed", width, height);
      await app.steps(["^Owed$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-owed-detail] [data-row=debtor-receipt]")`), `${at}: the pane with a receipt`);
      await sleep(300);
      const m = await app.evaluate(MEASURE);
      assert.deepEqual(m.overflow, [], `${at}: nothing clipped`);
      // 240px at most (C2a): the long receipt label may take a second line; nothing else wraps.
      assert.deepEqual(m.wrapped.filter((text) => !text.startsWith("Receipt for ")), [], `${at}: no other label wraps`);
      assert.ok([...m.row2, ...m.row3].every((b) => b.w <= 240), `${at}: 240px at most`);
      assert.equal(m.greySize, "17px", `${at}: grey label 17px`);
      assert.match(m.receipt, /Receipt for (?<!GH)₵12,345\.00 payment/);
      assert.equal(m.row1.length, 3, `${at}: Collect, Reminder, Call`);
      assert.ok(m.row1.every((b) => b.t === m.row1[0].t && b.flexDir === "row"), `${at}: row 1 one line, icon beside label`);
      assert.equal(m.row2.length, 3, `${at}: three row-2 buttons`);
      if (m.row2.every((b) => b.t === m.row2[0].t)) assert.ok(m.row2.every((b) => Math.abs(b.w - m.row2[0].w) <= 1), `${at}: equal width in one row`);
      assert.equal(m.row3.length, 2);
    }
  });
});
