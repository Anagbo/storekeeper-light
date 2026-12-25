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
  const row1 = [...pane.querySelectorAll("[data-row=debtor-actions] :is(button, a)")];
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

// The same people before they have paid anything: no receipt buttons.
for (const seed of ["owed", "nophone", "late"]) SEEDS[`${seed}Unpaid`] = SEEDS[seed].replace(/\n\s*await recordDebtPayment\(.*$/, "");

// Screen 32, SECOND FIX (corrected): on the rail (below 1024) the buttons are one column, 8px apart, the pane's
// inner width, and Collect, Reminder and Call are stacked. From 1024 (wide_v2 C, W2) no button is stretched: Collect is
// 240px, the others are as wide as their words, in rows, in the same order.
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
    actions: all("[data-row=debtor-actions] :is(button, a)"),
    gap: parseFloat(getComputedStyle(pane.querySelector("[data-row=debtor-actions]")).columnGap),
    offline: all("[data-receipt-offline]")[0]
  };
})()`;
// The page itself: nothing scrolls sideways and the page's Add debt button is inside the window.
const PAGE = `(() => {
  const add = [...document.querySelectorAll("button")].find((b) => b.offsetParent && /Add debt$/.test(b.textContent.trim()));
  return { scrollWidth: document.documentElement.scrollWidth, addRight: add.getBoundingClientRect().right, addCut: add.scrollWidth > add.clientWidth + 0.5 };
})()`;

const PAIR = /^Receipt for .* payment$|^Copy receipt$/;
const isPair = (b) => PAIR.test(b.name.replace(/\s+/g, " "));

// LAYOUT FIX 2 (25 Dec 2026), every wide width: the receipt and Copy receipt are on the 200px column grid, side by
// side and centred, or under each other and centred where the pane cannot hold both.
function assertPair(m, at) {
  const [receipt, copy] = m.five.filter(isPair);
  const middle = (m.left + m.right) / 2;
  for (const b of [receipt, copy]) assert.ok(Math.abs(b.w - 200) <= 0.5 && b.h >= 48, `${at}: ${b.name} is one column wide (${b.w})`);
  if (Math.abs(receipt.t - copy.t) <= 1) assert.ok(Math.abs((receipt.l + copy.r) / 2 - middle) <= 1, `${at}: the pair is centred`);
  else {
    assert.ok(copy.t >= receipt.b - 0.5, `${at}: Copy receipt is under the receipt`);
    for (const b of [receipt, copy]) assert.ok(Math.abs((b.l + b.r) / 2 - middle) <= 1, `${at}: ${b.name} is centred`);
  }
}

// From 1024 (wide_v2 C): Edit contact, Correct balance, the receipt, Copy receipt, the record in that order. All but
// the receipt pair are as wide as their words, in rows from the left; a button goes to the next row only when it does
// not fit, and the record starts a new row under the pair.
function assertRows(m, at, paid) {
  const names = m.five.map((b) => b.name.replace(/\s+/g, " "));
  const expected = [/^Edit contact$/, /^Correct balance$/, ...(paid ? [/^Receipt for .* payment$/, /^Copy receipt$/] : []), /^Show Ama Boateng the record$/];
  assert.equal(names.length, expected.length, `${at}: ${names.join(", ")}`);
  expected.forEach((name, i) => assert.match(names[i], name, `${at}: order`));
  if (paid) assertPair(m, at);
  const others = m.five.filter((b) => !isPair(b));
  assert.ok(Math.abs(others[0].l - m.left) <= 1, `${at}: from the left`);
  others.forEach((b, i) => {
    assert.ok(b.h >= 48 && Math.abs(b.h - others[0].h) <= 1, `${at}: one height (${others.map((x) => Math.round(x.h)).join(", ")})`);
    assert.ok(b.w <= 360, `${at}: ${b.name} is as wide as its words (${b.w})`);
    if (i === 0) return;
    const before = others[i - 1];
    if (paid && i === others.length - 1) {
      const copy = m.five[m.five.length - 2];
      assert.ok(Math.abs(b.l - m.left) <= 1 && b.t >= copy.b - 0.5, `${at}: ${b.name} starts a row under the pair`);
    } else if (Math.abs(b.t - before.t) <= 1) assert.ok(Math.abs(b.l - before.r - m.gap) <= 1, `${at}: ${b.name} ${m.gap}px after ${before.name}`);
    else {
      assert.ok(Math.abs(b.l - m.left) <= 1 && Math.abs(b.t - before.b - m.gap) <= 1, `${at}: ${b.name} starts the next row`);
      assert.ok(before.r + m.gap + b.w > m.right - 1, `${at}: ${b.name} did not fit beside ${before.name}`);
    }
  });
}

for (const [seed, who] of [["owed", "with a phone number"], ["nophone", "with no phone number"], ["late", "who is late"]]) {
  test(`wide Owed pane, exact spec, a person ${who}: 768, 1024, 1280, 1480 and 1900`, { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
      for (const [width, height, paid] of [[768, 1024], [1024, 768], [1280, 800], [1480, 900], [1900, 1000]].flatMap(([w, h]) => [[w, h, true], [w, h, false]])) {
        if (width < 1024 && !paid) continue;
        const at = `${width}${paid ? "" : " unpaid"}`;
        await app.open(paid ? seed : `${seed}Unpaid`, width, height);
        await app.steps(["^Owed$"]);
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-owed-detail] ${paid ? "[data-balance-receipt]" : "[data-show-record]"}")`), `${at}: the pane`);
        await sleep(300);
        const m = await app.evaluate(SPEC);
        assert.deepEqual(m.every.filter((b) => b.r > m.right + 0.5 || b.l < m.left - 0.5 || b.spills).map((b) => b.name), [], `${at}: nothing past the pane's inner edge`);
        if (width >= 1480) {
          const page = await app.evaluate(PAGE);
          assert.ok(page.scrollWidth <= width, `${at}: no sideways page scroll (${page.scrollWidth})`);
          assert.ok(page.addRight <= width && !page.addCut, `${at}: Add debt inside the window (${page.addRight})`);
        }

        if (width < 1024) {
          assert.equal(m.five.length, 5, `${at}: Edit contact, Correct balance, the record, receipt, Copy receipt`);
          const column = m.five.filter((b) => !isPair(b));
          assert.ok(column.every((b) => Math.abs(b.w - m.inner) <= 1), `${at}: all ${m.inner}px (${column.map((b) => Math.round(b.w)).join(", ")})`);
          assert.ok(column.every((b) => Math.abs(b.l - m.left) <= 1 && b.h >= 48), `${at}: left aligned, 48px or taller`);
          assert.ok(column.slice(1).every((b, i) => Math.abs(b.t - column[i].b - 8) <= 1), `${at}: one column, 8px apart (${column.slice(1).map((b, i) => Math.round(b.t - column[i].b)).join(", ")})`);
          assert.ok(Math.abs(m.five[3].t - m.five[2].b - 8) <= 1, `${at}: the pair 8px under the record`);
          assertPair(m, at);
        } else {
          assertRows(m, at, paid);
        }

        // A late person's WhatsApp reminder is the wide button above this row.
        assert.deepEqual(m.actions.map((b) => b.name), { owed: ["Collect", "Reminder", "Call"], nophone: ["Collect", "Reminder"], late: ["Collect", "Call"] }[seed], `${width}: the actions`);
        const [collect, second, call] = m.actions;
        if (width < 1024) {
          assert.ok(m.actions.every((b) => Math.abs(b.w - m.inner) <= 1), `${width}: each the pane's width (${m.actions.map((b) => Math.round(b.w)).join(", ")})`);
          assert.ok(m.actions.slice(1).every((b, i) => b.t >= m.actions[i].b - 0.5), `${width}: stacked`);
        } else {
          // wide_v2 C: Collect 240px; Reminder and Call as wide as their words and always in one row together.
          assert.ok(Math.abs(collect.w - 240) <= 0.5 && Math.abs(collect.l - m.left) <= 1, `${width}: Collect 240px at the left (${collect.w})`);
          assert.ok(m.actions.slice(1).every((b) => b.w < 200 && b.h >= 48), `${width}: the others by their words (${m.actions.map((b) => Math.round(b.w)).join(", ")})`);
          if (call) assert.ok(Math.abs(second.t - call.t) <= 0.5, `${width}: Call is never alone on a row`);
        }
      }
    });
  });
}

test("wide Owed pane offline: the line is full width directly under the receipt row", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[1024, 768], [1280, 800]]) {
      await app.open("owed", width, height);
      await app.steps(["^Owed$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-owed-detail] [data-balance-receipt]")`), `${width}: the pane`);
      await app.evaluate(`Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false }), window.dispatchEvent(new Event("offline"))`);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-owed-detail] [data-receipt-offline]")`), `${width}: the offline line`);
      await sleep(300);
      const m = await app.evaluate(SPEC);
      const [, , , copy, record] = m.five;
      assert.ok(Math.abs(m.offline.l - m.left) <= 1 && Math.abs(m.offline.r - m.right) <= 1, `${width}: full width`);
      assert.ok(Math.abs(m.offline.t - copy.b - m.gap) <= 1 && record.t >= m.offline.b, `${width}: directly under the receipt buttons`);
    }
  });
});

// The receipt button looks like Copy receipt and the record button (8 Dec 2026): dark outline and text,
// one font size and height; its long label may take two lines, never cut.
const LOOKS = `(() => [document.querySelector("[data-balance-receipt]"), [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Copy receipt"), document.querySelector("[data-show-record]")].map((el) => {
  const cs = getComputedStyle(el);
  // Text nodes only: in the wide grid the receipt icon is inside the label's span and is not a line.
  const range = document.createRange();
  range.selectNodeContents([...el.querySelector("span:last-of-type").childNodes].find((n) => n.nodeType === Node.TEXT_NODE));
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
      // One height everywhere. On the phone one width; on wide the pair shares its grid column (LAYOUT FIX 2).
      assert.ok([copy, record].every((b) => Math.abs(b.height - receipt.height) <= 1) && Math.abs(copy.width - receipt.width) <= 1 && (width >= 768 || Math.abs(record.width - receipt.width) <= 1), `${width}: one size (${[receipt, copy, record].map((b) => `${b.width}x${b.height}`).join(", ")})`);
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
      // On the rail the long receipt label may take a second line; nothing else wraps. In the wide grid any label may.
      if (width < 1024) assert.deepEqual(m.wrapped.filter((text) => !text.startsWith("Receipt for ")), [], `${at}: no other label wraps`);
      assert.equal(m.greySize, "17px", `${at}: grey label 17px`);
      assert.match(m.receipt, /Receipt for (?<!GH)₵12,345\.00 payment/);
      assert.equal(m.row1.length, 3, `${at}: Collect, Reminder, Call`);
      assert.ok(m.row1.every((b) => b.flexDir === "row"), `${at}: icon beside label`);
      if (width < 1024) assert.equal(m.row2.length, 3, `${at}: three row-2 buttons`);
      assert.equal(m.row3.length, 2);
    }
  });
});
