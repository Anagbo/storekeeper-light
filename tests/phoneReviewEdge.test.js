import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";
import { assertTintFlat, insetLine } from "./helpers/softLook.js";

// Phone review fixes, part 2 (25 Nov 2026), real Edge at 340 and 390px: the selected looks differ as
// specified (navy view, mint choice with a tick, solid action), Money spent shows exactly one solid green
// control, nothing scrolls sideways, helper text is 13px (wide_v2), Payment received's helper does not touch
// the dashed button, and Suppliers' Pay is full width when no supplier has a phone.

const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const WIDTHS = [340, 390];

const CHIPS = `(() => [...document.querySelectorAll("[data-chip]")].map((el) => {
  const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
  return { kind: el.dataset.chip, selected: el.dataset.selected === "true", text: el.textContent.trim(), bg: cs.backgroundColor, color: cs.color, border: cs.borderTopColor, borderWidth: cs.borderTopWidth, shadow: cs.boxShadow, tick: Boolean(el.querySelector("[data-chip-tick]")), left: r.left, right: r.right, top: r.top, height: r.height };
}))()`;

const PAGE = `(() => ({
  scroll: document.documentElement.scrollWidth <= innerWidth,
  solid: [...document.querySelectorAll("button[data-look='main']")].filter((el) => el.offsetParent).map((el) => el.textContent.trim()),
  small: [...document.querySelectorAll("[data-helper], [data-save-hint], [data-saved-subline]")].filter((el) => el.offsetParent).map((el) => ({ text: el.textContent.trim(), size: parseFloat(getComputedStyle(el).fontSize) }))
}))()`;

const rows = (chips, top) => chips.filter((chip) => Math.abs(chip.top - top) < 4);

test("selected states and the Money spent form (340, 390px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      // Money spent: no amount yet, so Save is disabled and says why; then an amount.
      await app.open("base", width, 800);
      await app.steps(["tab:Home", "^Money spent"]);
      await sleep(300);
      let page = await app.evaluate(PAGE);
      assert.ok(page.small.some((item) => item.text === "Enter an amount"), `${width}: Enter an amount under the disabled Save`);
      await app.steps(["type:10"]);
      await sleep(300);
      page = await app.evaluate(PAGE);
      assert.equal(page.solid.length, 1, `${width}: exactly one solid green control (${page.solid})`);
      assert.match(page.solid[0], /^Save/, `${width}: it is Save`);
      assert.ok(page.scroll, `${width}: no sideways scroll`);
      // Helper lines are 13px (wide_v2, 23 Dec 2026).
      assert.ok(page.small.every((item) => item.size === 13), `${width}: helper text is 13px`);
      const chips = await app.evaluate(CHIPS);
      const selected = chips.filter((chip) => chip.selected);
      assert.ok(selected.length >= 2, `${width}: Yes and Cash are selected`);
      for (const chip of selected) {
        assert.equal(chip.bg, "rgb(209, 250, 229)", `${width} ${chip.text}: mint`);
        assert.equal(chip.border, "rgb(3, 84, 63)", `${width} ${chip.text}: #03543F border`);
        // sweep_30b point 3: 1px border + 1px inside it, so choosing moves no word.
        assert.equal(parseFloat(chip.borderWidth) + insetLine(chip.shadow), 2, `${width} ${chip.text}: a 2px line`);
        assert.ok(chip.tick, `${width} ${chip.text}: has the tick`);
        assert.ok(chip.left >= 0 && chip.right <= width, `${width} ${chip.text}: inside the screen`);
      }
      for (const chip of chips.filter((item) => !item.selected)) {
        assertTintFlat(chip, `${width} ${chip.text}: unselected chip`);
        assert.ok(!chip.tick, `${width} ${chip.text}: no tick`);
      }
      // My money periods are a view switch: since point 14 (17 Dec 2026) the selected one is mint with the 2px dark-green
      // line, never the dark navy fill. sweep_30b point 3 (23 Dec 2026): the tick is in the corner, so it fits at 340.
      await app.open("base", width, 800);
      await app.menuRow("My money");
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-chip=view]").length === 3`), `${width}: the period buttons`);
      await sleep(400);
      const views = (await app.evaluate(CHIPS)).filter((chip) => chip.kind === "view");
      assert.equal(views.length, 3, `${width}: three period buttons`);
      const navy = views.filter((chip) => chip.selected);
      assert.equal(navy.length, 1, `${width}: one period is selected`);
      assert.notEqual(navy[0].bg, "rgb(15, 23, 42)", `${width}: never the dark fill`);
      assert.equal(navy[0].bg, "rgb(209, 250, 229)", `${width}: mint`);
      assert.equal(parseFloat(navy[0].borderWidth) + insetLine(navy[0].shadow), 2, `${width}: the 2px line`);
      assert.equal(navy[0].tick, true, `${width}: the period has the tick, in its corner`);
      // Collect sheet: Due now and Cash are mint choices with a tick, the three of a row fit on one line.
      await app.open("base", width, 800);
      await app.steps(["^Owed$", "^Collect from Amoto"]);
      // one_path_select_first_collect (ITEM 33): Cash is the shared payment tile (as on 55), Due now a choice chip.
      await waitFor(() => app.evaluate(`!document.querySelector("[data-loading-tile]") && document.querySelectorAll('[data-chip=choice][data-selected=true]').length >= 1 && !!document.querySelector('[data-payment-tile][aria-pressed=true]')`), `${width}: the Collect choices`);
      await sleep(400);
      const collect = await app.evaluate(CHIPS);
      const mint = collect.filter((chip) => chip.selected && chip.kind === "choice");
      assert.ok(mint.length >= 1, `${width}: Due now is a selected choice`);
      for (const chip of mint) assert.ok(chip.tick && chip.bg === "rgb(209, 250, 229)", `${width} ${chip.text}: mint with a tick`);
      const cash = await app.evaluate(`(() => { const b = document.querySelector('[data-payment-tile][aria-pressed=true]'); return { text: b.textContent.trim(), bg: getComputedStyle(b).backgroundColor, tick: !!b.querySelector("[data-tile-tick]") }; })()`);
      assert.deepEqual(cash, { text: "Cash", bg: "rgb(209, 250, 229)", tick: true }, `${width}: Cash is the selected payment tile, mint with a tick`);
      for (const chip of collect) assert.equal(rows(collect, chip.top).length <= 3, true, `${width}: at most three per row`);
      assert.ok(collect.every((chip) => chip.left >= 0 && chip.right <= width), `${width}: chips inside the screen`);
      assert.ok((await app.evaluate(PAGE)).scroll, `${width}: Collect has no sideways scroll`);
    }
  });
});

test("Payment received: the helper does not touch the dashed button; countdown inside the buttons (340, 390px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      await app.open("base", width, 900);
      await app.steps(["^Owed$", "^Collect from Amoto", "^Received$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-helper]") && !!document.querySelector("[data-add-phone]")`), `${width}: Payment received`);
      await sleep(500);
      const m = await app.evaluate(`(() => {
        const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
        const helper = document.querySelector("[data-helper]"); const add = document.querySelector("[data-add-phone]");
        return { helper: helper && { ...box(helper), size: parseFloat(getComputedStyle(helper).fontSize) }, add: add && { ...box(add), dashed: getComputedStyle(add).borderTopStyle },
          buttons: [...document.querySelectorAll("main button")].map((b) => b.textContent.replace(/\\s+/g, " ").trim()) };
      })()`);
      assert.ok(m.helper && m.add, `${width}: helper and add-phone button are there`);
      assert.equal(m.helper.size, 13, `${width}: helper is 13px`);
      assert.notEqual(m.add.dashed, "dashed", `${width}: the add-phone button is never dashed (point 13)`);
      assert.ok(m.add.top - m.helper.bottom >= 8, `${width}: the helper does not touch the dashed button (${m.add.top - m.helper.bottom}px)`);
      assert.ok(m.buttons.some((text) => /^Undo · \d+s$/.test(text)), `${width}: the countdown is inside Undo (${m.buttons})`);
      assert.ok(m.buttons.some((text) => /^WhatsApp · \d+s$/.test(text)), `${width}: and inside the WhatsApp button`);
      assert.ok(m.buttons.some((text) => /^Copy receipt · \d+s$/.test(text)), `${width}: and inside Copy receipt`);
      assert.ok((await app.evaluate(PAGE)).scroll, `${width}: no sideways scroll`);
    }
  });
});

test("Saved as credit (Add debt): the name once, no waiting line, one add-phone line (340, 390px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      await app.open("base", width, 900);
      await app.steps(["^Owed$", "Add debt$", "^[AK]?Amoto", "^Next", "^1$", "^0$", "type:Rice", "^Next", "^Save · "]);
      await app.shows("See Amoto’s details");
      await sleep(300);
      const m = await app.evaluate(`(() => {
        const text = document.querySelector("main").textContent;
        const add = document.querySelector("[data-add-phone-whatsapp]");
        const lines = new Set(); if (add) { const range = document.createRange(); range.selectNodeContents(add); for (const r of range.getClientRects()) if (r.width > 0) lines.add(Math.round(r.top / 4)); }
        return { text, names: (text.match(/Amoto owes/g) ?? []).length, waiting: /waiting/i.test(text), thisSaleLine: /This sale GH/.test(text), addText: add && add.textContent.trim(), addLines: lines.size, paidRows: document.querySelectorAll("[data-event-detail='paid-today']").length, scroll: document.documentElement.scrollWidth <= innerWidth };
      })()`);
      assert.equal(m.names, 1, `${width}: the name appears once`);
      assert.ok(!m.waiting, `${width}: no waiting line`);
      assert.equal(m.addText, "+ Add phone number", `${width}: the add-phone label`);
      assert.equal(m.addLines, 1, `${width}: the add-phone label is one line`);
      assert.ok(m.scroll, `${width}: no sideways scroll`);
    }
  });
});

// Fold check (polish 7): on Saved as credit without a phone, Done is fully visible without scrolling at the
// two common phone sizes. The px above the bottom edge (negative = below it) is printed for the report;
// 360x640 is measured and printed only (a very short screen may scroll).
const FOLD_SIZES = [[360, 740, true], [390, 844, true], [360, 640, false]];
const FOLD_FLOWS = [
  ["Sell → Owe", ["sell:amount", "^5$", "^Owe$", "^[AK]?Amoto", "^Next", "^Save · "], "base"],
  ["Add debt", ["^Owed$", "Add debt$", "^[AK]?Amoto", "^Next", "^1$", "^0$", "type:Rice", "^Next", "^Save · "], "base"],
  ["Add debt with a phone", ["^Owed$", "Add debt$", "^[AK]?Amoto", "^Next", "^1$", "^0$", "type:Rice", "^Next", "^Save · "], "withPhone"]
];

test("Saved as credit without a phone: Done is visible without scrolling (360x740, 390x844; 360x640 reported)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height, mustFit] of FOLD_SIZES) {
      for (const [flow, steps, seed] of FOLD_FLOWS) {
        await app.open(seed, width, height);
        await app.steps(steps);
        await app.shows("See Amoto’s details");
        await sleep(300);
        const m = await app.evaluate(`(() => {
          const done = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Done");
          const r = done.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, height: r.height, gap: innerHeight - r.bottom };
        })()`);
        console.log(`fold ${flow} ${width}x${height}: Done bottom ${m.bottom.toFixed(1)}, ${m.gap.toFixed(1)}px above the bottom edge (height ${m.height.toFixed(1)})`);
        assert.ok(m.height >= 47.5, `${flow} ${width}x${height}: Done is 48px or taller`);
        // PDF RECEIPT BUTTON (26 Dec 2026): one more 56px button on 31 (Sell → Owe), so at 360x740 Done starts below the
        // fold and is reached by scrolling, whole. Add debt has no PDF receipt and still fits.
        if (flow === "Sell → Owe" && height === 740) {
          const end = await app.evaluate(`(() => {
            const area = document.querySelector("[data-page-area]");
            area.scrollTop = area.scrollHeight;
            const r = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Done").getBoundingClientRect();
            return { top: r.top, gap: innerHeight - r.bottom };
          })()`);
          assert.ok(end.gap >= 0 && end.top >= 0, `${flow} ${width}x${height}: Done is fully visible at the end of the scroll (${end.gap}px above the bottom)`);
        } else if (mustFit) assert.ok(m.gap >= 0 && m.top >= 0, `${flow} ${width}x${height}: Done is fully visible (${m.gap}px above the bottom)`);
      }
    }
  });
});

test("Suppliers: Pay is full width when no supplier has a phone (340, 390px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      await app.open("suppliers", width, 900);
      await app.menuRow("My money");
      await app.click("You owe suppliers");
      await app.shows("^Pay");
      await sleep(400);
      const m = await app.evaluate(`(() => {
        const cards = [...document.querySelectorAll("[data-supplier]")];
        return cards.map((card) => {
          const pay = [...card.querySelectorAll("button")].find((b) => /^Pay/.test(b.textContent.trim()));
          const c = card.getBoundingClientRect(); const p = pay && pay.getBoundingClientRect();
          return { slot: Boolean(card.querySelector("[data-call-slot]")), card: c.width, pay: p ? p.width : 0 };
        });
      })()`);
      assert.ok(m.length > 0, `${width}: supplier cards`);
      for (const card of m) {
        assert.ok(!card.slot, `${width}: no empty Call slot`);
        assert.ok(card.pay > card.card * 0.4, `${width}: Pay is full width, not squeezed beside an empty slot (${card.pay} of ${card.card})`);
      }
    }
  });
});

const TILES = `(() => [...document.querySelectorAll("[data-payment-tile]")].filter((el) => el.offsetParent).map((el) => {
  const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
  const tick = el.querySelector("[data-tile-tick]"); const tr = tick && tick.getBoundingClientRect();
  const label = el.querySelector("span:not([data-tile-tick])");
  return { text: el.textContent.trim(), selected: el.getAttribute("aria-pressed") === "true", disabled: el.disabled, bg: cs.backgroundColor, border: cs.borderTopColor, borderWidth: cs.borderTopWidth, color: cs.color,
    labelSize: label ? parseFloat(getComputedStyle(label).fontSize) : 0, height: r.height, left: r.left, right: r.right, tick: Boolean(tick), tickSize: tr ? tr.width : 0, tickInside: tr ? tr.right <= r.right + 0.5 && tr.top >= r.top - 0.5 : false };
}))()`;

function checkTiles(tiles, width, where, minHeight) {
  assert.ok(tiles.length >= 3, `${width} ${where}: Cash, MoMo and Owe tiles`);
  const selected = tiles.filter((tile) => tile.selected);
  assert.equal(selected.length, 1, `${width} ${where}: one tile is selected`);
  const [tile] = selected;
  assert.equal(tile.bg, "rgb(209, 250, 229)", `${width} ${where}: mint fill`);
  assert.equal(tile.border, "rgb(3, 84, 63)", `${width} ${where}: #03543F border`);
  assert.equal(tile.borderWidth, "2px", `${width} ${where}: 2px border`);
  assert.ok(tile.tick && tile.tickInside, `${width} ${where}: the tick badge is in the top-right corner`);
  assert.equal(Math.round(tile.tickSize), 16, `${width} ${where}: the tick badge is 16px`);
  for (const item of tiles) {
    assert.ok(item.labelSize >= 15, `${width} ${where} ${item.text}: label is 15px or more (${item.labelSize})`);
    assert.ok(item.height >= minHeight - 0.5, `${width} ${where} ${item.text}: ${minHeight}px or taller (${item.height})`);
    assert.ok(item.left >= 0 && item.right <= width, `${width} ${where} ${item.text}: inside the screen`);
    if (!item.selected && !item.disabled) {
      assertTintFlat(item, `${width} ${where} ${item.text}: unselected tile`);
      assert.ok(!item.tick, `${width} ${where} ${item.text}: no tick`);
    }
  }
}

// one_path_select_first (ITEM 27): 15 has no payment tiles; the tiles of a keypad sale are on 55.
test("Payment tiles on Review and pay (keypad sale and items): mint, tick, 15px label; none on Sell (340, 390px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      await app.open("base", width, 900);
      await app.steps(["sell:amount"]);
      await app.shows("Sell by amount");
      await sleep(300);
      assert.deepEqual(await app.evaluate(TILES), [], `${width}: no payment tiles on Sell`);
      const split = await app.evaluate(`[...document.querySelectorAll("button")].some((b) => (b.getAttribute("aria-label") === "Split payment" || b.textContent.trim() === "Split") && b.offsetParent)`);
      assert.equal(split, false, `${width}: no Split tile on Sell`);
      assert.ok((await app.evaluate(PAGE)).scroll, `${width}: Sell has no sideways scroll`);
      await app.steps(["^5$", "^Next · "]);
      await sleep(400);
      checkTiles(await app.evaluate(TILES), width, "Review and pay (keypad sale)", 60);
      await app.open("base", width, 900);
      await app.steps(["sell:amount", "Sell with items", "^Rice", "^Next"]);
      await sleep(400);
      checkTiles(await app.evaluate(TILES), width, "Review and pay", 60);
      assert.ok((await app.evaluate(PAGE)).scroll, `${width}: Review has no sideways scroll`);
    }
  });
});

test("Saved as credit after a payment today: one Paid today row, method in the label, Now owes (340, 390px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      await app.open("base", width, 900);
      await app.steps(["sell:amount", "^5$", "^Owe$", "^[AK]?Amoto", "^Next", "A little at a time", "type:2", "^Today$"]);
      await sleep(300);
      // MoneyField: the accessible name is "Amount paid today, Ghana cedis".
      await app.evaluate(`document.querySelector("input[aria-label^='Amount paid today']").focus()`);
      await app.type("3");
      await sleep(200);
      await app.steps(["^Save plan$"]);
      await app.shows("See Amoto’s details");
      await sleep(300);
      const m = await app.evaluate(`(() => {
        const card = document.querySelector("[data-debt-saved-rows]"); const text = card ? card.textContent : "";
        const rows = card ? [...card.querySelectorAll("[data-event-detail]")].map((el) => el.dataset.eventDetail) : [];
        const paid = [...document.querySelectorAll("[data-event-detail='paid-today']")];
        const cs = card && getComputedStyle(card);
        return { soft: cs && [cs.backgroundColor, cs.borderTopWidth], rows, paidCount: paid.length, paidInCard: paid.every((el) => card && card.contains(el)), paidText: paid[0] && paid[0].textContent.replace(/\\s+/g, " ").trim(), text, scroll: document.documentElement.scrollWidth <= innerWidth };
      })()`);
      assert.equal(m.paidCount, 1, `${width}: one Paid today row`);
      assert.ok(m.paidInCard, `${width}: it is inside the card`);
      assert.match(m.paidText, /^Paid today · Cash/, `${width}: a single method is named in the label (${m.paidText})`);
      assert.deepEqual(m.rows, ["before", "added", "paid-today", "now-owes"], `${width}: no per-method sub-rows`);
      // saved_credit_layout "a soft card" (rules_global.soft_tiles): #F1F5F9; 16b b (17 Dec 2026): on the grey
      // page it has the 1px #E2E8F0 hairline (was no border).
      assert.deepEqual(m.soft, ["rgb(241, 245, 249)", "1px"], `${width}: the card is the soft tile with its hairline`);
      assert.ok(!/MoMo/.test(m.text), `${width}: no MoMo row`);
      assert.match(m.text, /Now owes/, `${width}: the Now owes row`);
      assert.ok(m.scroll, `${width}: no sideways scroll`);
    }
  });
});

// Polish 6 (form_fields): the name and phone fields carry a grey example (Stock on credit, New supplier).
test("Stock on credit, New supplier: grey example placeholders on Supplier name and Phone (340, 390px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      await app.open("suppliers", width, 900);
      await app.steps(["tab:Home", "^Money spent", "type:10", "^Stock$", "^No$", "New supplier$"]);
      await sleep(400);
      const m = await app.evaluate(`(() => {
        const inputs = [...document.querySelectorAll("input[data-example-placeholder]")];
        return { fields: inputs.map((i) => ({ type: i.type, placeholder: i.placeholder, value: i.value, color: getComputedStyle(i, "::placeholder").color, label: i.closest("label")?.textContent.trim() })), scroll: document.documentElement.scrollWidth <= innerWidth };
      })()`);
      const byLabel = (re) => m.fields.find((f) => re.test(f.label));
      assert.equal(byLabel(/name/i)?.placeholder, "For example: Kofi", `${width}: the supplier name example`);
      assert.equal(byLabel(/phone/i)?.placeholder, "For example: 024 123 4567", `${width}: the phone example`);
      // Only these two: the empty Pay by DateField hides its native text and shows its own grey "Choose a date".
      for (const field of [byLabel(/name/i), byLabel(/phone/i)]) assert.equal(field.color, "rgb(100, 116, 139)", `${width} ${field.label}: the placeholder is #64748B`);
      assert.ok(m.scroll, `${width}: no sideways scroll`);
    }
  });
});
