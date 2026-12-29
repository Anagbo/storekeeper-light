import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { TINT_BG } from "./helpers/softLook.js";
import { SCREEN_SYMBOL } from "./helpers/money.js";

// Wide Items polish (24 Nov 2026) in real Edge at 768 (rail) and 1280 (sidebar), and the phone at 390:
// title Items; Delete item (left), Cancel and Save (240px, right) inside the pane; + New item outlined while a form is open; field text 17px or more;
// the starter dialog has Close (icon-only since back_button) and keeps its action visible while the list scrolls by itself.
const LONG = "Extra long item name that keeps going to test the wide form pane ".repeat(2).trim().slice(0, 80);
const SEEDS = { items: `await setPreference("posSetupCompleted", true); await createProduct({ name: ${JSON.stringify(LONG)}, pricePesewas: 123456 }); await createProduct({ name: "Bread", pricePesewas: 500 });` };

const PANE = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { t: r.top, b: r.bottom, l: r.left, r: r.right, w: r.width }; };
  const pane = document.querySelector("[data-items-pane]");
  const save = pane.querySelector("button[type=submit]");
  const del = pane.querySelector("[data-delete-item]");
  const inputs = [...pane.querySelectorAll("input:not([role=switch])")];
  const prefix = [...pane.querySelectorAll("span")].filter((s) => s.textContent.trim() === "${SCREEN_SYMBOL}").pop();
  const size = (e) => parseFloat(getComputedStyle(e).fontSize);
  return { pane: box(pane), save: box(save), del: box(del), cancel: box(pane.querySelector("[data-cancel-item]")), scroll: document.documentElement.scrollWidth <= innerWidth, inputs: inputs.map(size), prefix: size(prefix) };
})()`;

const TOP = `(() => {
  // The starter list is in the foot of the list since 29 Dec 2026 (items_page point 4).
  const btn = (re) => [...document.querySelectorAll("[data-items-top] button, [data-items-foot] button")].find((b) => re.test(b.getAttribute("aria-label") || b.textContent.trim()));
  const nw = btn(/New item/), st = btn(/starter list|Starter list/i);
  const s = (b) => { const c = getComputedStyle(b); return { bg: c.backgroundColor, border: c.borderTopColor, pressed: b.getAttribute("aria-pressed"), look: b.dataset.look, focused: document.activeElement === b, label: b.textContent.trim() }; };
  const save = document.querySelector("[data-items-pane] button[type=submit]");
  return { saveBg: save ? getComputedStyle(save).backgroundColor : null, title: document.querySelector("h1")?.textContent.trim(), newItem: s(nw), starter: s(st) };
})()`;

const DIALOG = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const p = document.querySelector("[data-wide-dialog]");
  if (!p) return null;
  // back_button: Close is icon-only (its accessible name says Close, no visible word), in the sheet header beside the title.
  const close = p.querySelector("h2")?.closest("[data-sheet-header]")?.querySelector('button[aria-label="Close"]');
  const head = close && { textContent: close.getAttribute("aria-label") + (close.textContent.trim() ? " + visible " + close.textContent.trim() : "") };
  const act = [...p.querySelectorAll("button")].find((b) => /^(Add \d+ items?|Add 1 item|Add items?)/i.test(b.textContent.trim()));
  const scrollers = [...p.querySelectorAll("*")].filter((e) => getComputedStyle(e).overflowY === "auto" && e.scrollHeight > e.clientHeight);
  return { header: head?.textContent.trim(), actionBottom: act ? act.getBoundingClientRect().bottom : null, innerHeight, panelScroll: p.scrollHeight - p.clientHeight, inner: scrollers.length, doc: document.documentElement.scrollHeight - innerHeight };
})()`;

test("wide Items polish in Edge (768, 1280) and the phone title", { skip: browser ? false : "no Chrome or Edge found", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[768, 1024], [1280, 800]]) {
      const at = String(width);
      await app.open("items", width, height);
      await app.click("^Items$");
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-row]").length === 2`), `${at}: rows`);
      const closed = await app.evaluate(TOP);
      assert.equal(closed.title, "Items", `${at}: wide title Items`);
      // rules_global.items_page points 1 and 2 (24 Dec 2026): the first item is open, so New item is outlined from the start.
      assert.equal(closed.newItem.look, "other", `${at}: New item is outlined beside the item that opened by itself`);
      await app.evaluate(`[...document.querySelectorAll("[data-items-top] button")].find((b) => /New item/.test(b.textContent)).focus()`);
      await app.click("New item$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-items-pane]")`), `${at}: the New item form`);
      assert.equal((await app.evaluate(TOP)).newItem.focused, true, `${at}: the same button keeps its focus`);
      await app.click("^Extra long");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-items-pane] [data-delete-item]")`), `${at}: form`);
      await sleep(300);
      const m = await app.evaluate(PANE);
      for (const [name, b] of [["Save", m.save], ["Delete item", m.del]]) assert.ok(b.l >= m.pane.l && b.r <= m.pane.r, `${at}: ${name} inside the pane (${b.l}-${b.r} in ${m.pane.l}-${m.pane.r})`);
      // wide_v2 C and rules_global.items_page point 2: Save 240px at the right end, Cancel to its left, Delete item at the
      // left end; in a narrow pane Save is on the line under them.
      const sameRow = Math.abs(m.save.t - m.del.t) < 4;
      assert.equal(sameRow, width === 1280, `${at}: one row of buttons only in the wide pane`);
      assert.ok(m.del.l - m.pane.l < 30 && Math.abs(m.cancel.t - m.del.t) < 4 && m.cancel.l - m.del.r >= 15.5, `${at}: Delete item at the left, Cancel apart from it (${JSON.stringify([m.pane, m.del, m.cancel])})`);
      assert.ok(Math.abs(m.save.w - 240) < 1 && m.pane.r - m.save.r < 30, `${at}: Save 240px at the right (${m.save.w}px, ${m.pane.r - m.save.r}px from the edge)`);
      if (sameRow) assert.ok(m.save.l - m.cancel.r >= 11.5, `${at}: Cancel to the left of Save, 12px apart`);
      else assert.ok(m.cancel.b <= m.save.t && Math.abs(m.cancel.r - m.save.r) < 1, `${at}: wrapped, Cancel and Save both at the right`);
      assert.ok(m.scroll, `${at}: no sideways scroll`);
      for (const size of [...m.inputs, m.prefix]) assert.ok(size >= 17, `${at}: field text 17px or more (${JSON.stringify([m.inputs, m.prefix])})`);

      // wide_v2 J: while a form is open only its Save is green; New item is a secondary button like the starter list's.
      const editing = await app.evaluate(TOP);
      assert.ok(editing.newItem.bg === TINT_BG && editing.newItem.bg !== editing.saveBg, `${at}: New item is not green beside an open form (${editing.newItem.bg})`);
      assert.equal(editing.newItem.pressed, "false", `${at}: New item not pressed`);
      assert.ok(editing.starter.bg === TINT_BG && editing.starter.border !== "rgb(15, 23, 42)" && editing.starter.pressed === null, `${at}: starter button is a tint button, no dark outline`);
      await app.click("New item$");
      await sleep(200);
      const active = await app.evaluate(TOP);
      assert.equal(active.newItem.pressed, "true", `${at}: New item pressed`);
      assert.equal(active.newItem.bg, TINT_BG, `${at}: New item stays secondary while its own form is open`);

      // The starter dialog: Close, action visible, the list scrolls inside.
      await app.click("tarter list");
      const d = await waitFor(() => app.evaluate(DIALOG), `${at}: starter dialog`);
      await sleep(300);
      const d2 = await app.evaluate(DIALOG);
      assert.match(d2.header ?? "", /^Close$/, `${at}: the dialog header has the icon-only Close (accessible name Close, no visible word): ${d2.header}`);
      assert.ok(d2.panelScroll <= 1 && d2.doc <= 0, `${at}: the dialog and page do not scroll`);
      assert.ok(d2.inner >= 1, `${at}: the list scrolls by itself`);
    }
    await app.open("items", 390, 844);
    await app.tab("Items"); // Items is a tab of the shell (layout_v2 point 5).
    await waitFor(() => app.evaluate(`[...document.querySelectorAll("main h1")].some((h) => h.textContent.trim() === "Items")`), "phone title Items (wide_v2 E, 23 Dec 2026)");
  });
});
