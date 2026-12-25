import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { screenMoney } from "./helpers/money.js";

// Wide D9 (20 and 55 on one screen) in real Edge at 768x1024, 1024x768, 1280x800 and 1440x900, with a
// GH₵1,000,000.00 line and a long name in the sale (total GH₵1,000,045.00): no sideways scroll, the total and every line amount
// whole, no wrapped label (Split payment may take two lines), the four tiles in a 2x2 grid, text 17px
// or larger (tags 15px, helper lines 13px since wide_v2, 23 Dec 2026), 38 as a centred dialog over D9, focus rings visible.
const SEEDS = {
  items: `await setPreference("posSetupCompleted", true);
    await createProduct({ name: "Generator", pricePesewas: 100000000 });
    await createProduct({ name: "Cooking oil premium", pricePesewas: 4500 });
    await createProduct({ name: "Bread", pricePesewas: 500 });`
};

const MEASURE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const box = (el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, l: r.left, r: r.right, t: r.top, b: r.bottom }; };
  const lines = (el) => { const tops = new Set(); const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { if (!n.textContent.trim() || n.parentElement.closest("[aria-hidden=true]")) continue; const r = document.createRange(); r.selectNodeContents(n); for (const b of r.getClientRects()) if (b.width > 0) tops.add(Math.round(b.top / 4)); } return tops.size; };
  const name = (el) => el.getAttribute("aria-label") || el.textContent.replace(/\\s+/g, " ").trim();
  // A selected tile's ×n badge sits over the tile's corner on purpose (wiring 20 "Item tiles"); a tile is
  // clipped only when its name or price goes past it.
  const overflow = (el) => el.matches("[data-item-tile]")
    ? [...el.children].filter((c) => !c.matches("[data-count-badge]")).some((c) => c.scrollWidth > c.clientWidth + 0.5 || c.getBoundingClientRect().right > el.getBoundingClientRect().right + 0.5)
    : el.scrollWidth > el.clientWidth + 0.5;
  const controls = [...document.querySelectorAll("main button")].filter((el) => el.getClientRects().length).map((el) => ({ label: name(el), lines: lines(el), overflow: overflow(el), ...box(el) }));
  const tiles = ["Cash", "MoMo", "Owe", "Split payment"].map((label) => controls.find((c) => c.label === label));
  const total = document.querySelector("[aria-labelledby=this-sale] output");
  const amounts = [...document.querySelectorAll("[aria-labelledby=this-sale] b")].map((el) => ({ text: el.textContent, lines: lines(el), clipped: el.scrollWidth > el.clientWidth + 0.5 }));
  const small = [...document.querySelectorAll("main p, main output, main h1, main h2, main b, main strong, main span")].filter((el) => el.getClientRects().length && el.textContent.trim() && !el.closest("[aria-hidden=true], .sr-only, .text-helper") && !el.querySelector("p, span, strong, b"))
    .filter((el) => parseFloat(getComputedStyle(el).fontSize) < (el.matches("[data-count-badge]") ? 15 : 17)).map((el) => el.tagName + " " + getComputedStyle(el).fontSize + " " + el.textContent.trim().slice(0, 30));
  const names = [...document.querySelectorAll("[data-line-name]")].filter((el) => el.getClientRects().length).map((el) => {
    const row = el.parentElement.getBoundingClientRect();
    const text = el.textContent.trim();
    return { text, lines: lines(el), words: text.split(/s+/).length, share: el.getBoundingClientRect().width / row.width, wide: el.scrollWidth > el.clientWidth + 0.5 };
  });
  const sale = document.querySelector("[aria-labelledby=this-sale]"), totalRow = document.querySelector("[data-sale-total]");
  const tr = totalRow.getBoundingClientRect(), pr = sale.getBoundingClientRect(), lab = totalRow.querySelector("strong").getBoundingClientRect(), out = total.getBoundingClientRect();
  const rows = [...document.querySelectorAll("[data-sale-line]")].map((el) => { const bin = el.querySelector("button[aria-label^=Remove]").getBoundingClientRect(), amt = el.querySelector("b").getBoundingClientRect(); return { binBelowAmount: bin.top >= amt.bottom - 1, binRight: Math.abs(bin.right - el.getBoundingClientRect().right) < 1 }; });
  return {
    names, rows, pane: pr.width, totalFits: tr.left <= lab.left + 0.5 && out.right <= tr.right + 0.5 && out.left >= tr.left - 0.5 && (lab.bottom <= out.top + 1 || lab.right <= out.left + 1), totalPx: parseFloat(getComputedStyle(total).fontSize),
    innerWidth, scrollWidth: document.documentElement.scrollWidth, d9: !!document.querySelector("[data-sell-items-wide]"),
    total: { text: total.textContent, lines: lines(total), clipped: total.scrollWidth > total.clientWidth + 0.5, size: getComputedStyle(total).fontSize },
    controls, tiles, amounts, small
  };
})()`;

const DIALOG = `(() => { const d = document.querySelector("[role=dialog][aria-modal=true]"); if (!d) return null; const r = d.getBoundingClientRect(); return { w: r.width, l: r.left, r: r.right, t: r.top, b: r.bottom, innerWidth, innerHeight, behind: !!document.querySelector("[inert] [data-sell-items-wide]") }; })()`;

const FOCUS = `(() => [...document.querySelectorAll("main button, main input")].filter((el) => el.getClientRects().length && !el.disabled).map((el) => { el.focus(); const target = el.matches("input") ? el.closest("label") : el; const cs = getComputedStyle(target); return { label: el.getAttribute("aria-label") || el.placeholder || el.textContent.trim(), isField: el.matches("input"), visible: el.matches(":focus-visible"), style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) }; }))()`;

const SIZES = [[768, 1024], [1024, 768], [1280, 800], [1440, 900]];

test("wide Sell with items (D9) at 768, 1024, 1280 and 1440: fits, amounts whole, labels on one line, 38 as a dialog, focus rings", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    const key = async (k, code = k, vk = k.charCodeAt(0)) => {
      await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk });
      await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
    };
    for (const [width, height] of SIZES) {
      const at = `${width}x${height}`;
      await app.open("items", width, height);
      await app.sellByAmount();
      // A tap on a tile adds one; 38 opens from the quantity of its line.
      await app.steps(["Sell with items", "^Generator, ", "^Cooking oil premium, "]);
      await app.shows("^Quantity Cooking oil premium ");
      // A real tap focuses the quantity; the test click does not.
      await app.evaluate(`document.querySelector("[aria-label=\\"Quantity Cooking oil premium\\"]").focus()`);
      await app.steps(["^Quantity Cooking oil premium$"]);
      const d = await waitFor(() => app.evaluate(DIALOG), `${at}: 38 as a dialog`);
      assert.ok(d.behind, `${at}: D9 behind the dialog, inert`);
      assert.ok(Math.abs(d.w - Math.min(520, width - 32)) < 1 && d.l >= 0 && d.r <= d.innerWidth && d.b <= d.innerHeight, `${at}: dialog centred, 520px (${d.w})`);
      await key("Escape", "Escape", 27);
      await sleep(200);
      assert.equal(await app.evaluate(DIALOG), null, `${at}: Escape closes 38`);
      const active = await app.evaluate(`document.activeElement.tagName + "|" + (document.activeElement.getAttribute("aria-label") || "")`);
      assert.match(active, /\|Quantity Cooking oil premium$/, `${at}: focus returns to the quantity that opened 38 (${active})`);
      await sleep(300);
      const m = await app.evaluate(MEASURE);
      assert.ok(m.d9, `${at}: D9`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll (${m.scrollWidth})`);
      assert.equal(m.total.text, `${screenMoney(100004500)}`, `${at}: the total`);
      assert.ok(m.total.lines === 1 && !m.total.clipped, `${at}: total whole on one line (${m.total.size})`);
      for (const n of m.names) assert.ok(n.lines <= n.words && !n.wide && n.share >= 0.4, `${at}: name "${n.text}" wraps between words only (${n.lines} lines, ${n.words} words, ${Math.round(n.share * 100)}% of the row)`);
      for (const r of m.rows) assert.ok(r.binBelowAmount && r.binRight, `${at}: two rows per line, the bin at the right of row 2`);
      assert.ok(m.totalFits && m.totalPx >= 28, `${at}: Total label and amount fit (${m.totalPx}px)`);
      if (width >= 1280) assert.ok(m.pane >= 440 - 0.5, `${at}: right pane at least 440px (${m.pane})`);
      for (const a of m.amounts) assert.ok(a.lines === 1 && !a.clipped, `${at}: line amount ${a.text} whole`);
      assert.ok(m.amounts.some((a) => a.text === `${screenMoney(100000000)}`), `${at}: ${screenMoney(100000000)} shown`);
      for (const c of m.controls) {
        assert.ok(!c.overflow && c.r <= m.innerWidth + 0.5, `${at}: "${c.label}" not clipped`);
        if (!/^(Generator|Cooking|Bread)/.test(c.label)) assert.ok(c.lines <= (c.label === "Split payment" ? 2 : 1), `${at}: "${c.label}" on one line (${c.lines})`);
        assert.ok(c.h >= 48, `${at}: "${c.label}" tall enough (${c.h})`);
      }
      const [cash, momo, owe, split] = m.tiles;
      assert.ok(Math.abs(cash.t - momo.t) < 1 && Math.abs(owe.t - split.t) < 1 && owe.t > cash.b - 1 && Math.abs(cash.l - owe.l) < 1, `${at}: the tiles are a 2x2 grid`);
      assert.deepEqual(m.small, [], `${at}: text 17px or larger (tags 15px)`);
      await key("Tab", "Tab", 9);
      const rings = await app.evaluate(FOCUS);
      for (const r of rings) // Point 5: buttons 3px, text fields 2px dark green.
      for (const r of rings) assert.ok(r.visible && r.style === "solid" && r.width === (r.isField ? 2 : 3), `${at}: focus ring on "${r.label}" (${r.style} ${r.width})`);
      console.log(`${at}: total ${m.total.size}, ${m.controls.length} controls`);
    }
  });
});
