import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Wide Owed detail pane (E): Collect, Reminder and Call with the icon beside the label, then one column of Edit
// contact, Correct balance, Show {Name} the record, the receipt button and Copy receipt. Nothing clips, and
// "Receipt for GH₵12,345.00 payment" may take two lines.
const SEEDS = { owed: `await setPreference("posSetupCompleted", true);
  const { recordDebtPayment } = await import("./src/db/debts.js");
  const { debtId } = await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: 2000000, dueDate: new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10), now: Date.now() - 86400000 * 5 });
  await recordDebtPayment({ debtId, amountPesewas: 1234500, paymentMethod: "cash" });` };
SEEDS.nophone = SEEDS.owed.replace(`phone: "0244123456", `, "");
SEEDS.late = SEEDS.owed.replace("Date.now() + 9 * 86400000", "Date.now() - 3 * 86400000");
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

// Screen 32, SECOND FIX (corrected): the five buttons are one column, 8px apart: the pane's inner width on the
// rail (below 1024), 240px from 1024. Collect, Reminder and Call are stacked full width on the rail; from 1024
// Collect and Reminder are equal (two halves of the pane, or beside Call).
const SPEC = `(() => {
  const pane = document.querySelector("[data-owed-detail]");
  const cs = getComputedStyle(pane);
  const box = pane.getBoundingClientRect();
  const left = box.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
  const right = box.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight);
  const rect = (el) => { const r = el.getBoundingClientRect(); return { name: el.textContent.trim(), l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height, spills: el.scrollWidth > el.clientWidth + 0.5 }; };
  const all = (sel) => [...pane.querySelectorAll(sel)].filter((el) => el.getClientRects().length).map(rect);
  return {
    left, right, inner: right - left,
    every: all("button, a[href]"),
    five: all(":is([data-row=debtor-secondary], [data-row=debtor-receipt]) button"),
    actions: all("[data-row=debtor-actions] > *")
  };
})()`;

for (const [seed, who] of [["owed", "with a phone number"], ["nophone", "with no phone number"], ["late", "who is late"]]) {
  test(`wide Owed pane, exact spec, a person ${who}: 768, 1024, 1280 and 1900`, { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
      for (const [width, height] of [[768, 1024], [1024, 768], [1280, 800], [1900, 1000]]) {
        await app.open(seed, width, height);
        await app.steps(["^Owed$"]);
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-owed-detail] [data-row=debtor-receipt]")`), `${width}: the pane with a receipt`);
        await sleep(300);
        const m = await app.evaluate(SPEC);
        assert.deepEqual(m.every.filter((b) => b.r > m.right + 0.5 || b.l < m.left - 0.5 || b.spills).map((b) => b.name), [], `${width}: nothing past the pane's inner edge`);

        assert.equal(m.five.length, 5, `${width}: Edit contact, Correct balance, the record, receipt, Copy receipt`);
        const wanted = width < 1024 ? m.inner : 240;
        assert.ok(m.five.every((b) => Math.abs(b.w - wanted) <= 1), `${width}: all ${wanted}px (${m.five.map((b) => Math.round(b.w)).join(", ")})`);
        assert.ok(m.five.every((b) => Math.abs(b.l - m.left) <= 1 && b.h >= 48), `${width}: left aligned, 48px or taller`);
        assert.ok(m.five.slice(1).every((b, i) => Math.abs(b.t - m.five[i].b - 8) <= 1), `${width}: one column, 8px apart (${m.five.slice(1).map((b, i) => Math.round(b.t - m.five[i].b)).join(", ")})`);

        // A late person's WhatsApp reminder is the wide button above this row.
        assert.deepEqual(m.actions.map((b) => b.name), { owed: ["Collect", "Reminder", "Call"], nophone: ["Collect", "Reminder"], late: ["Collect", "Call"] }[seed], `${width}: the actions`);
        const [collect, second, call] = m.actions;
        if (width < 1024) {
          assert.ok(m.actions.every((b) => Math.abs(b.w - m.inner) <= 1), `${width}: each the pane's width (${m.actions.map((b) => Math.round(b.w)).join(", ")})`);
          assert.ok(m.actions.slice(1).every((b, i) => b.t >= m.actions[i].b - 0.5), `${width}: stacked`);
        } else {
          assert.ok(m.actions.every((b) => Math.abs(b.t - collect.t) <= 0.5), `${width}: one row`);
          if (seed !== "late") assert.ok(Math.abs(collect.w - second.w) <= 1, `${width}: Collect and Reminder equal (${Math.round(collect.w)}, ${Math.round(second.w)})`);
          assert.ok(Math.abs(collect.l - m.left) <= 1 && Math.abs((call ?? second).r - m.right) <= 1, `${width}: the row fills the pane`);
        }
      }
    });
  });
}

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
      if (width >= 1024) assert.ok([...m.row2, ...m.row3].every((b) => b.w <= 240), `${at}: 240px on wide`);
      assert.equal(m.greySize, "17px", `${at}: grey label 17px`);
      assert.match(m.receipt, /Receipt for (?<!GH)₵12,345\.00 payment/);
      assert.equal(m.row1.length, 3, `${at}: Collect, Reminder, Call`);
      assert.ok(m.row1.every((b) => b.flexDir === "row"), `${at}: icon beside label`);
      assert.equal(m.row2.length, 3, `${at}: three row-2 buttons`);
      assert.equal(m.row3.length, 2);
    }
  });
});
