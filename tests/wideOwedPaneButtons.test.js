import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { ACTION_BUTTON } from "./helpers/cardButtons.js";

// Wide Owed detail pane (wiring WIDE PERSON GRID, 25 Dec 2026): from 1024 two columns of 200px, every row centred,
// the icon beside the label; below that the phone's arrangement at the pane's width. Nothing clips, and
// "Receipt for GH₵12,345.00 payment" may take two lines.
const SEEDS = { owed: `await setPreference("posSetupCompleted", true);
  const { recordDebtPayment } = await import("./src/db/debts.js");
  const { debtId } = await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: 2000000, dueDate: new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10), now: Date.now() - 86400000 * 5 });
  await recordDebtPayment({ debtId, amountPesewas: 1234500, paymentMethod: "cash" });` };
SEEDS.nophone = SEEDS.owed.replace(`phone: "0244123456", `, "");
SEEDS.late = SEEDS.owed.replace("Date.now() + 9 * 86400000", "Date.now() - 3 * 86400000");
const MEASURE = `(() => {
  const pane = document.querySelector("[data-owed-detail]");
  const all = [...pane.querySelectorAll("button, a[href]")].filter((el) => el.getClientRects().length);
  const named = (name) => all.find((el) => el.textContent.trim() === name);
  const grey = [...pane.querySelectorAll("p")].find((p) => /owes/.test(p.textContent));
  return {
    actions: [named("Collect"), named("Reminder"), named("Call")].filter(Boolean).map((el) => getComputedStyle(el).flexDirection),
    overflow: all.filter((el) => el.scrollWidth > el.clientWidth + 0.5 || el.getBoundingClientRect().right > pane.getBoundingClientRect().right + 0.5).map((el) => el.textContent.trim()),
    wrapped: all.filter((el) => { const kids = [...el.querySelectorAll("span")]; return kids.some((k) => k.getBoundingClientRect().height > parseFloat(getComputedStyle(k).lineHeight || 20) * 1.5); }).map((el) => el.textContent.trim()),
    greySize: grey && getComputedStyle(grey).fontSize,
    receipt: pane.querySelector("[data-balance-receipt]")?.textContent.trim(),
  };
})()`;

// The same people before they have paid anything: no receipt buttons.
for (const seed of ["owed", "nophone", "late"]) SEEDS[`${seed}Unpaid`] = SEEDS[seed].replace(/\n\s*await recordDebtPayment\(.*$/, "");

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
    person: all("[data-debtor-pane] :is(${ACTION_BUTTON}, a[href])"),
    offline: all("[data-receipt-offline]")[0]
  };
})()`;
// The page itself: nothing scrolls sideways and the page's Add debt button is inside the window.
const PAGE = `(() => {
  const add = [...document.querySelectorAll("button")].find((b) => b.offsetParent && /Add debt$/.test(b.textContent.trim()));
  return { scrollWidth: document.documentElement.scrollWidth, addRight: add.getBoundingClientRect().right, addCut: add.scrollWidth > add.clientWidth + 0.5 };
})()`;

const short = (name) => name.replace(/\s+/g, " ").replace(/^Receipt for .* payment$/, "Receipt");
const IN_CARD = /^(Get signature|Invoice)$/;

// The buttons as the eye reads them: one list per line.
function lines(buttons) {
  const rows = [];
  for (const b of [...buttons].sort((a, c) => a.t - c.t || a.l - c.l)) {
    if (rows.length && Math.abs(rows.at(-1)[0].t - b.t) <= 1) rows.at(-1).push(b);
    else rows.push([b]);
  }
  return rows;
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

        const late = seed === "late";
        const reminder = late ? "Send reminder on WhatsApp" : "Reminder";
        const call = seed === "nophone" ? [] : ["Call"];
        const receipts = paid ? ["Receipt", "Copy receipt"] : [];
        const record = "Show Ama Boateng the record";
        const person = m.person.filter((b) => !IN_CARD.test(b.name));
        const middle = (m.left + m.right) / 2;
        assert.ok(m.person.every((b) => b.h >= 48), `${at}: 48px or taller`);

        if (width < 1024) {
          const expected = [...(late ? [[reminder]] : []), ["Collect", ...(late ? [] : [reminder]), ...call],
            ...[record, ...receipts, "Edit contact", "Correct balance", "+ Add to debt"].map((name) => [name])];
          assert.deepEqual(lines(person).map((row) => row.map((b) => short(b.name))), expected, `${at}: the phone's order`);
          for (const row of lines(person)) {
            assert.ok(Math.abs(row[0].l - m.left) <= 1 && Math.abs(row.at(-1).r - m.right) <= 1, `${at}: ${row.map((b) => b.name)} the pane's width`);
            assert.ok(row.every((b) => Math.abs(b.w - row[0].w) <= 0.5), `${at}: equal columns`);
          }
        } else {
          // Two columns; a button that is not there leaves no cell; the receipt pair is always a row of its own
          // (RECEIPT PAIR ON WIDE, 26 Dec 2026); "+ Add to debt" has the last row.
          const cells = ["Collect", reminder, ...call, "Edit contact", "Correct balance", record];
          const expected = [];
          for (let i = 0; i < cells.length; i += 2) expected.push(cells.slice(i, i + 2));
          if (receipts.length) expected.push(receipts);
          expected.push(["+ Add to debt"]);
          assert.deepEqual(lines(person).map((row) => row.map((b) => short(b.name))), expected, `${at}: the order`);
          assert.deepEqual(person.map((b) => short(b.name)), expected.flat(), `${at}: the focus order`);
          assert.ok(m.person.every((b) => Math.abs(b.w - 200) <= 0.5), `${at}: one column width (${m.person.map((b) => Math.round(b.w)).join(", ")})`);
          for (const row of lines(m.person)) assert.ok(Math.abs((row[0].l + row.at(-1).r) / 2 - middle) <= 1, `${at}: ${row.map((b) => b.name)} centred`);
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
      const receipt = m.person.find((b) => short(b.name) === "Receipt");
      const copy = m.person.find((b) => b.name === "Copy receipt");
      const add = m.person.find((b) => b.name === "+ Add to debt");
      assert.ok(Math.abs(receipt.t - copy.t) <= 1, `${width}: the pair in one row`);
      assert.ok(m.offline.l <= receipt.l + 1 && m.offline.r >= copy.r - 1, `${width}: the line spans both columns`);
      assert.ok(Math.abs(m.offline.t - copy.b - 8) <= 1 && add.t >= m.offline.b, `${width}: 8px under the receipt buttons`);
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
      // One width everywhere. One height too, except in the two-column grid (from 1024), where the height is one per row
      // and the record button is in another row, where a long name takes a second line.
      assert.ok([copy, record].every((b) => Math.abs(b.width - receipt.width) <= 1) && Math.abs(copy.height - receipt.height) <= 1 && (width >= 1024 || Math.abs(record.height - receipt.height) <= 1), `${width}: one size (${[receipt, copy, record].map((b) => `${b.width}x${b.height}`).join(", ")})`);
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
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-owed-detail] [data-balance-receipt]")`), `${at}: the pane with a receipt`);
      await sleep(300);
      const m = await app.evaluate(MEASURE);
      assert.deepEqual(m.overflow, [], `${at}: nothing clipped`);
      // On the rail the long receipt label may take a second line; nothing else wraps. In the wide grid any label may.
      if (width < 1024) assert.deepEqual(m.wrapped.filter((text) => !text.startsWith("Receipt for ")), [], `${at}: no other label wraps`);
      assert.equal(m.greySize, "17px", `${at}: grey label 17px`);
      assert.match(m.receipt, /Receipt for (?<!GH)₵12,345\.00 payment/);
      // The phone's arrangement has the icon above the label, the grid beside it.
      assert.deepEqual(m.actions, Array(3).fill(width < 1024 ? "column" : "row"), `${at}: Collect, Reminder, Call`);
    }
  });
});
