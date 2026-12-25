import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { SCREEN_SYMBOL, screenMoney } from "./helpers/money.js";

// Wide D10 (19 A little at a time) in real Edge at 768x1024, 1024x768, 1280x800 and 1440x900: Kofi Mensah
// owes GH₵987,700.00, a GH₵12,345.00 sale on credit makes Owed GH₵1,000,045.00; GH₵12,345.00 paid today
// in cash. One 640px column (wide_v2, W3, 23 Dec 2026), Owed a row above the first field; no sideways scroll; no clipped amount;
// one Paying today panel; Save plan in the action bar (wide_v2 B); labels 17px or larger, helper lines
// 13px (wide_v2, 23 Dec 2026: the shared text-helper class only; none 16px); targets 48px or taller.
const SEEDS = { kofi: `await setPreference("posSetupCompleted", true); await recordCreditSale({ name: "Kofi Mensah", amountPesewas: 98770000, now: Date.now() - 3 * 86400000 });` };

const MEASURE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const box = (el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, l: r.left, r: r.right, t: r.top, b: r.bottom }; };
  const lines = (el) => { const tops = new Set(); const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { if (!n.textContent.trim() || n.parentElement.closest("[aria-hidden=true]")) continue; const r = document.createRange(); r.selectNodeContents(n); for (const b of r.getClientRects()) if (b.width > 0) tops.add(Math.round(b.top / 4)); } return tops.size; };
  const panel = document.querySelector("[data-task-column]");
  if (!panel) return null;
  const form = panel.querySelector("[data-d10-form]"), summary = panel.querySelector("[data-d10-summary]");
  const name = (el) => el.getAttribute("aria-label") || el.textContent.replace(/\\s+/g, " ").trim();
  // A word split over two lines inside a button (a mid-word break).
  const broken = (el) => { const out = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const re = /\\S+/g; let m; while ((m = re.exec(n.textContent))) { const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); if (new Set([...r.getClientRects()].filter((b) => b.width > 0).map((b) => Math.round(b.top / 4))).size > 1) out.push(m[0]); } } return out; };
  const controls = [...panel.querySelectorAll("button, input")].filter((el) => el.getClientRects().length).map((el) => ({ label: name(el) || el.type, lines: el.tagName === "BUTTON" ? lines(el) : 1, broken: el.tagName === "BUTTON" ? broken(el) : [], overflow: el.tagName === "BUTTON" && el.scrollWidth > el.clientWidth + 0.5, ...box(el.tagName === "INPUT" && el.type !== "date" ? el.parentElement : el) }));
  const texts = [];
  const w = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const el = n.parentElement;
    if (!n.textContent.trim() || el.closest("[aria-hidden=true]") || !el.getClientRects().length) continue;
    const cs = getComputedStyle(el);
    texts.push({ text: n.textContent.trim().slice(0, 40), helper: Boolean(el.closest(".text-helper")), size: parseFloat(cs.fontSize), clipped: el.scrollWidth > el.clientWidth + 0.5 && cs.overflow !== "visible" });
  }
  const bar = panel.querySelector("[data-action-bar=panel]");
  const save = [...bar.querySelectorAll("button")].find((b) => /Save plan/.test(b.textContent));
  const paying = [...document.querySelectorAll("[data-paying-today]")];
  const owed = form.querySelector("[data-owed-tile] strong");
  const first = form.querySelector("label");
  const payingBox = paying[0] && box(paying[0]);
  const amountEdges = paying[0] ? [...paying[0].querySelectorAll("[data-paying-today-amount]")].map((el) => Math.round(el.getBoundingClientRect().right)) : [];
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    panel: box(panel), form: box(form), summary: box(summary), save: save && { ...box(save), lines: lines(save) },
    bar: box(bar),
    paying: paying.length, payingInSummary: paying.every((el) => summary.contains(el)), payingBg: paying[0] && getComputedStyle(paying[0]).backgroundColor, payingBorder: paying[0] && getComputedStyle(paying[0]).borderTopWidth, payingBox, amountEdges,
    tile: box(form.querySelector("[data-owed-tile]")), first: box(first),
    owed: owed && { text: owed.textContent, size: owed.style.fontSize, px: parseFloat(getComputedStyle(owed).fontSize), clipped: owed.scrollWidth > owed.clientWidth + 0.5 },
    controls, texts,
    text: panel.textContent
  };
})()`;

const SIZES = [[768, 1024], [1024, 768], [1280, 800], [1440, 900]];
const LABELS_17 = ["How much each time?", "How often?", "First payment", "Amount paid today", "Next payment date", "How is it paid?", "Every week", "Every 2 weeks", "Every month", "Today", "Cash", "MoMo", "Split payment", "Owed", "Paying today", "Total today"];

test("D10 in real Edge at 768, 1024, 1280 and 1440 with GH₵12,345.00 and GH₵1,000,045.00", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    const key = async (k) => {
      await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: `Digit${k}`, text: k, windowsVirtualKeyCode: k.charCodeAt(0) });
      await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: `Digit${k}`, windowsVirtualKeyCode: k.charCodeAt(0) });
    };
    // MoneyField names are "{label}, Ghana cedis": find the input by the start of its accessible name.
    const field = async (label, text) => {
      await waitFor(() => app.evaluate(`(() => { const el = document.querySelector('input[aria-label^="${label}"]'); if (!el) return false; el.focus(); el.select?.(); return true; })()`), label);
      await app.type(text);
      await sleep(200);
    };
    for (const [width, height] of SIZES) {
      const at = `${width}x${height}`;
      await app.open("kofi", width, height);
      await app.toSell();
      // Each digit must be on screen before the next is sent. Typed this fast, Sell used to roll the pad back
      // on its own params echo (12 then 3 showed GH₵13.00; once a cleared pad gave GH₵2,345.00 and Owed
      // GH₵990,045.00), so this also guards that fix.
      const shown = `document.querySelector("main output")?.textContent`;
      await waitFor(async () => (await app.evaluate(shown)) === `${screenMoney(0)}`, `${at}: Sell showing ${screenMoney(0)}`);
      await sleep(200);
      for (let i = 1; i <= 5; i += 1) {
        const want = `${SCREEN_SYMBOL}${Number("12345".slice(0, i)).toLocaleString("en-US")}.00`;
        await key("12345"[i - 1]);
        let last;
        await waitFor(async () => (last = await app.evaluate(shown)) === want, `${at}: Sell showing ${want}`, 5000).catch((e) => { throw new Error(`${e.message} (showing ${last})`); });
      }
      await app.steps(["^Owe$", "Kofi Mensah", "^Next", "A little at a time"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-d10]")`), `${at}: 19 D10`);
      await waitFor(() => app.evaluate(`document.querySelector("[data-d10-form] [data-owed-tile] strong")?.textContent === "${screenMoney(100004500)}"`), `${at}: D10 showing Owed ${screenMoney(100004500)}`);
      await field("How much each time?", "2");
      // The longest Next cycle label: "Next cycle (Every 2 weeks)".
      await app.steps(["^Every 2 weeks$", "^Today$"]);
      await field("Amount paid today", "12345");
      await app.steps(["^Cash$"]);
      await sleep(400);
      const m = await app.evaluate(MEASURE);
      assert.ok(m, `${at}: task column`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll (${m.scrollWidth})`);
      assert.ok(m.panel.w <= 640.5, `${at}: panel 640px at most (${m.panel.w})`);
      assert.ok(m.first.t >= m.tile.b && [m.first, m.tile].every((b) => Math.abs(b.w - m.form.w) < 1), `${at}: Owed, then How much each time?, each the full width`);
      assert.ok(m.summary.t >= m.form.b && Math.abs(m.summary.w - m.form.w) < 1, `${at}: Paying today under the form, as wide as it`);
      assert.equal(m.paying, 1, `${at}: exactly one Paying today panel`);
      assert.ok(m.payingInSummary, `${at}: panel in the summary`);
      assert.equal(m.payingBg, "rgb(241, 245, 249)", `${at}: soft tile`);
      assert.equal(m.payingBorder, "0px", `${at}: no border`);
      assert.equal(new Set(m.amountEdges).size, 1, `${at}: amounts share one right edge (${m.amountEdges})`);
      assert.match(m.text, /Total today\s*(?<!GH)₵12,345\.00/);
      assert.match(m.text, /Still owed · Kofi Mensah\s*(?<!GH)₵987,700\.00/);
      assert.equal(m.owed.text, `${screenMoney(100004500)}`);
      assert.ok(!m.owed.clipped && m.owed.px === 18, `${at}: Owed ${m.owed.px}px, not clipped`);
      // wide_v2 B: Save plan is 240px at the right of the action bar, always in the window, with no empty height
      // above it (before: 380px at the bottom of the summary, 270 to 397px below the last line).
      assert.ok(m.save && m.save.lines === 1 && Math.abs(m.save.w - 240) < 1 && m.save.h >= 56, `${at}: Save plan 240px (${m.save?.w}px wide, ${m.save?.h}px tall)`);
      assert.ok(Math.abs(m.bar.r - m.save.r - 28) < 1.5, `${at}: Save plan at the right of the bar`);
      assert.ok(m.save.t >= 0 && m.save.b <= height + 0.5, `${at}: Save plan visible without scrolling (${m.save.t}-${m.save.b})`);
      assert.ok(m.bar.t - Math.max(m.form.b, m.summary.b) <= 24, `${at}: no gap above the bar (${m.bar.t - Math.max(m.form.b, m.summary.b)}px)`);
      for (const c of m.controls) {
        assert.ok(!c.overflow && c.r <= m.panel.r + 0.5, `${at}: "${c.label}" not clipped`);
        assert.ok(c.h >= 48, `${at}: "${c.label}" 48px or taller (${c.h})`);
      }
      assert.deepEqual(m.texts.filter((t) => t.clipped && /(?<!GH)₵/.test(t.text)), [], `${at}: no clipped amount`);
      assert.deepEqual(m.texts.filter((t) => (t.helper ? t.size !== 13 : t.size < 15 || t.size === 16)), [], `${at}: helper lines 13px, no other text under 15px or at 16px`);
      for (const label of LABELS_17) {
        const found = m.texts.find((t) => t.text === label);
        assert.ok(found && found.size >= 17, `${at}: "${label}" 17px or larger (${found?.size})`);
      }
      // By design only the How often and Next cycle chips may take two lines (the selected chip's inline tick,
      // 5a74990, makes "Every 2 weeks" two lines at 1024 and 1280): between words, never three lines, and as
      // tall as the other chips of its row. Every other button label stays on one line.
      const MAY_WRAP = /^(Every week|Every 2 weeks|Every month|Next cycle)/;
      const wrapped = m.controls.filter((c) => c.lines > 1 && !(MAY_WRAP.test(c.label) && c.lines === 2)).map((c) => c.label);
      assert.deepEqual(wrapped, [], `${at}: no wrapped button label`);
      assert.deepEqual(m.controls.filter((c) => c.broken.length).map((c) => `${c.label}: ${c.broken}`), [], `${at}: no word broken inside a button`);
      for (const group of [/^Every /, /^(Today|Next cycle)/]) {
        const chips = m.controls.filter((c) => group.test(c.label));
        assert.ok(chips.length >= 2 && chips.every((c) => Math.abs(c.h - chips[0].h) < 0.5 && c.h >= 48), `${at}: the ${group} chips are one height (${chips.map((c) => `${c.label} ${Math.round(c.h)}`)})`);
      }
      console.log(`${at}: panel ${Math.round(m.panel.w)}px, form ${Math.round(m.form.w)}px, summary ${Math.round(m.summary.w)}px, Owed ${m.owed.px}px, wrapped: ${wrapped.join("; ") || "none"}`);
    }
  });
});

// Owner, 25 Dec 2026: Owed is a row like "For" above it, and in the amount field the symbol, the 0.00 and the
// typed number share one size and weight. SHOTS_19_DIR=<folder> also writes the pictures.
const ROWS = `(() => {
  const look = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return { left: r.left, right: r.right, height: Math.round(r.height), background: s.backgroundColor, radius: s.borderRadius }; };
  const type = (el, pseudo) => { const s = getComputedStyle(el, pseudo); return [s.fontSize, s.fontWeight]; };
  const row = document.querySelector("[data-owed-tile]"), why = document.querySelector("[data-credit-for]");
  const symbol = document.querySelector("[data-money-symbol]"), input = document.querySelector("[data-money-field] input"), figure = row.querySelector("strong");
  return {
    why: look(why), owed: look(row), order: why.getBoundingClientRect().bottom <= row.getBoundingClientRect().top,
    figure: figure.textContent, figureRight: figure.getBoundingClientRect().right, bold: getComputedStyle(figure).fontWeight,
    symbol: type(symbol), number: type(input), placeholder: type(input, "::placeholder"),
    colours: [getComputedStyle(symbol).color, getComputedStyle(input, "::placeholder").color],
    gap: input.getBoundingClientRect().left - symbol.getBoundingClientRect().right,
    sideways: document.documentElement.scrollWidth > innerWidth
  };
})()`;

test("19 at 340 and 1280: Owed is a row like For; one size and weight in the amount field, empty and typed", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const [width, height] of [[340, 740], [1280, 800]]) {
      const at = `${width}px`;
      await app.open("kofi", width, height);
      await app.steps(["sell:amount", "^5$", "^Owe$", "Kofi Mensah", "^Next"]);
      await waitFor(() => app.evaluate(`(() => { const el = document.querySelector("#credit-reason"); el?.focus(); return Boolean(el); })()`), `${at}: the reason on 18`);
      await app.type("Apple");
      await app.steps(["A little at a time"]);
      await waitFor(() => app.evaluate(`Boolean(document.querySelector("[data-owed-tile] strong") && document.querySelector("[data-money-field]"))`), `${at}: 19`);
      await sleep(300);
      const empty = await app.evaluate(ROWS);
      if (process.env.SHOTS_19_DIR) {
        const { data } = await app.send("Page.captureScreenshot", { format: "png" });
        mkdirSync(process.env.SHOTS_19_DIR, { recursive: true });
        writeFileSync(join(process.env.SHOTS_19_DIR, `19-${width}.png`), Buffer.from(data, "base64"));
      }
      assert.equal(empty.order, true, `${at}: Owed under For`);
      assert.deepEqual(empty.owed, empty.why, `${at}: the same row`);
      assert.equal(empty.figure, screenMoney(98770500), at);
      assert.ok(Math.abs(empty.owed.right - empty.figureRight - 12) < 1, `${at}: the figure at the right`);
      assert.equal(empty.bold, "700", at);
      assert.deepEqual(empty.placeholder, empty.symbol, `${at}: empty, one size and weight`);
      assert.equal(new Set(empty.colours).size, 1, `${at}: one grey (${empty.colours})`);
      assert.ok(Math.abs(empty.gap) < 0.5, `${at}: no gap after the symbol (${empty.gap}px)`);
      assert.equal(empty.sideways, false, at);

      await app.evaluate(`(document.querySelector("[data-money-field] input").focus(), true)`);
      await app.type("20");
      await sleep(200);
      const typed = await app.evaluate(ROWS);
      assert.deepEqual([typed.symbol, typed.number], [empty.symbol, empty.symbol], `${at}: typed, the same`);
      assert.ok(Math.abs(typed.gap) < 0.5, `${at}: typed, no gap (${typed.gap}px)`);
      assert.equal(typed.sideways, false, at);
    }
  });
});
