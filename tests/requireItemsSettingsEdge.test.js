import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.sell_items_first 4 on 47 in real Edge: the owner's “Salespersons must add items” row
// (switch, helper, and the disabled reason “Add items first.” with no item) at 340px and on the wide
// Settings pane, on the pilot plan and on Free (where it is the only Preferences row). Nothing
// overflows and the row is a 48px target.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const FREE = ALL.filter((name) => !["view_reports", "view_profit", "set_costs", "choose_palette", "choose_export_look"].includes(name));
const owner = (caps, plan) => `await rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ${JSON.stringify(caps)}, limits: { max_salespersons: 1, max_shops: 1 }, planId: "${plan}" }, { replace: true });`;
const ITEM = `await createProduct({ name: "Sugar", pricePesewas: 800 });`;

const SEEDS = {
  pilotItems: `const shopId = await openFreshShop(); ${ITEM} ${owner(ALL, "pilot")}`,
  pilotEmpty: `const shopId = await openFreshShop(); ${owner(ALL, "pilot")}`,
  freeItems: `const shopId = await openFreshShop(); ${ITEM} ${owner(FREE, "free")}`,
  freeEmpty: `const shopId = await openFreshShop(); ${owner(FREE, "free")}`,
  freeItemsOn: `const shopId = await openFreshShop(); ${ITEM} ${owner(FREE, "free")} await (await import("./src/db/shops.js")).updateShopFields({ requireItems: true });`
};

// Every state the row was ever drawn in, from its first moment on the page: a switch that is disabled, off or
// “Add items first.” only until the shop's data arrives is a fault, however short.
const WATCH = `
  window.__drawn = [];
  new MutationObserver(() => {
    const input = document.getElementById("settings-require-items");
    if (!input) return;
    const now = (input.disabled ? "disabled" : "enabled") + (input.checked ? " on" : " off") + (document.getElementById("settings-require-items-why") ? " with the reason" : "");
    if (window.__drawn.at(-1) !== now) window.__drawn.push(now);
  }).observe(document, { childList: true, subtree: true, attributes: true });
`;

const ROW = `(() => {
  const input = document.getElementById("settings-require-items");
  if (!input) return null;
  const row = input.closest("label");
  const help = document.getElementById("settings-require-items-help");
  const track = input.nextElementSibling;
  const box = (el) => el.getBoundingClientRect();
  const lineHeight = parseFloat(getComputedStyle(help).lineHeight);
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    disabled: input.disabled, checked: input.checked,
    help: help.innerText.trim(), helpLines: Math.round(box(help).height / lineHeight),
    helpClipped: help.scrollWidth > help.clientWidth,
    rowHeight: box(row).height, rowLeft: box(row).left, rowRight: box(row).right,
    trackRight: box(track).right, profit: !!document.getElementById("settings-profit"),
    // The thin line between Show estimated profit and this row: the Settings cards' row line.
    // (Tailwind 4's divide-y is the bottom border of every row but the last.)
    line: (() => { const profit = document.getElementById("settings-profit")?.closest("label"); return profit ? getComputedStyle(profit).borderBottomWidth + " " + getComputedStyle(profit).borderBottomColor : "none"; })(),
    lastRowLine: getComputedStyle(row).borderBottomWidth,
    cardLine: (() => { const first = document.querySelector(".divide-y.divide-edge-soft > :not(:last-child)"); return first ? getComputedStyle(first).borderBottomWidth + " " + getComputedStyle(first).borderBottomColor : null; })()
  };
})()`;

const SHOTS = "agent-handoff/layout-shots";
async function shot(app, name) {
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, "base64"));
}

// The Signature amount row of Preferences (26 Dec 2026), just before Prices, and its sheet.
const SIGNATURE_ROW = `(() => {
  const row = document.querySelector("[data-signature-amount-row] > button");
  if (!row) return null;
  row.scrollIntoView({ block: "center" });
  const r = row.getBoundingClientRect();
  const value = row.querySelector("[data-signature-amount-value]");
  const card = row.closest("[data-preferences-rows]") ?? document.querySelector("section[aria-labelledby=settings-preferences] > div");
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth, height: r.height, left: r.left, right: r.right,
    value: value.textContent, valueRight: value.getBoundingClientRect().right,
    // The arrow of a row that opens: after the amount, on its line, inside the row.
    arrow: (() => { const a = row.querySelector("[data-row-arrow]"); if (!a) return null; const b = a.getBoundingClientRect(), v = value.getBoundingClientRect(); return { width: b.width, left: b.left, right: b.right, off: Math.abs((b.top + b.bottom) / 2 - (v.top + v.bottom) / 2) }; })(),
    sizes: [...row.querySelectorAll("span")].filter((span) => !span.matches("[data-row-hint]") && !span.querySelector("[data-row-hint]")).map((span) => parseFloat(getComputedStyle(span).fontSize)),
    // The hint of this row and of Prices: under the label, 13px, with the value and the arrow centred on the row.
    hints: [row, document.querySelector("[data-prices-row] > button")].map((button) => {
      const name = button.querySelector("[data-row-name]").getBoundingClientRect(), hint = button.querySelector("[data-row-hint]"), h = hint.getBoundingClientRect(), at = button.getBoundingClientRect();
      const arrow = button.querySelector("[data-row-arrow]").getBoundingClientRect();
      return { text: hint.textContent, size: getComputedStyle(hint).fontSize, under: h.top >= name.bottom - 0.5, inside: h.right <= arrow.left + 0.5 && h.left >= at.left, whole: hint.scrollWidth <= hint.clientWidth,
        height: at.height, centred: Math.abs((arrow.top + arrow.bottom) / 2 - (at.top + at.bottom) / 2) };
    }),
    // Signature amount is the row just before Prices, and Prices is the last row (contract 28 Dec 2026).
    beforePrices: Boolean(row.parentElement.nextElementSibling?.matches("[data-prices-row]")),
    pricesLast: Boolean(card.lastElementChild?.matches("[data-prices-row]"))
  };
})()`;
const SIGNATURE_SHEET = `(() => {
  const form = document.querySelector("[data-signature-amount-form]");
  const panel = form?.closest("[role=dialog]");
  if (!panel) return null;
  const box = (el) => el.getBoundingClientRect();
  const input = form.querySelector("input");
  const help = document.getElementById("settings-signature-amount-help");
  const save = form.querySelector("[data-signature-amount-save]");
  const inner = [...form.querySelectorAll("button, input, p, h2, [data-money-field]")].map(box);
  return {
    innerWidth, innerHeight, scrollWidth: document.documentElement.scrollWidth,
    panel: { left: box(panel).left, right: box(panel).right, top: box(panel).top, bottom: box(panel).bottom, sw: panel.scrollWidth, cw: panel.clientWidth },
    inside: inner.every((r) => r.left >= box(panel).left - 0.5 && r.right <= box(panel).right + 0.5),
    value: input.value, name: input.getAttribute("aria-label"), inputSize: parseFloat(getComputedStyle(input).fontSize),
    help: help.innerText.trim(), helpSize: getComputedStyle(help).fontSize, helpClipped: help.scrollWidth > help.clientWidth,
    saveHeight: box(save).height, saveWidth: box(save).width
  };
})()`;

function checkRow(row, at) {
  assert.ok(row.height >= 56, `${at}: a 56px target (${row.height})`);
  assert.ok(row.left >= 0 && row.right <= row.innerWidth && row.valueRight <= row.right + 0.5, `${at}: the row is inside the screen`);
  assert.ok(row.arrow && row.arrow.width > 0, `${at}: the arrow is drawn`);
  assert.ok(row.arrow.left >= row.valueRight && row.arrow.right <= row.right + 0.5 && row.arrow.off <= 2, `${at}: the arrow is after the amount, on its line (${JSON.stringify(row.arrow)})`);
  assert.ok(row.sizes.every((size) => size >= 17), `${at}: 17px or larger (${row.sizes})`);
  assert.deepEqual(row.hints.map((hint) => hint.text), ["When a customer must sign for credit.", "Sell at retail, wholesale or other prices."], `${at}: the hints`);
  for (const hint of row.hints) assert.ok(hint.size === "13px" && hint.under && hint.inside && hint.whole && hint.height >= 56 && hint.centred <= 1.5, `${at}: ${JSON.stringify(hint)}`);
  assert.ok(row.scrollWidth <= row.innerWidth, `${at}: no sideways scroll`);
}

test("47 Signature amount in Edge at 340x667 and 1280: the row with its arrow and with Never, its sheet, nothing overflowing", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { pilot: SEEDS.pilotItems }, env: ENV }, async (app) => {
    for (const visit of [{ ...VISITS[0], height: 667 }, VISITS[2]]) {
      const at = `${visit.width}px`;
      await app.open("pilot", visit.width, visit.height);
      await app.steps(visit.settings);
      const row = await waitFor(() => app.evaluate(SIGNATURE_ROW), `${at}: the Signature amount row`);
      // The second width opens the same shop again: the seed makes it fresh, so the default is back.
      assert.equal(row.value, "₵50.00", `${at}: the default`);
      assert.ok(row.beforePrices, `${at}: the row just before Prices`);
      assert.ok(row.pricesLast, `${at}: Prices is the last row of the card`);
      checkRow(row, at);
      await shot(app, `sigfix-row-${visit.width}`);

      await app.evaluate(`document.querySelector("[data-signature-amount-row] > button").click()`);
      const sheet = await waitFor(() => app.evaluate(SIGNATURE_SHEET), `${at}: the sheet`);
      await sleep(300);
      await shot(app, `sigfix-sheet-${visit.width}`);
      assert.equal(sheet.value, "50", `${at}: filled with the amount in force`);
      assert.equal(sheet.name, "Signature amount, Ghana cedis", `${at}: the field's name`);
      assert.equal(sheet.help, "Credit of this amount or more asks your customer to sign. Leave empty to never ask.", `${at}: the helper`);
      assert.equal(sheet.helpSize, "13px", `${at}: helper size`);
      assert.equal(sheet.helpClipped, false, `${at}: helper not clipped`);
      assert.ok(sheet.inputSize >= 17, `${at}: field text ${sheet.inputSize}px`);
      assert.ok(sheet.saveHeight >= 48, `${at}: Save is ${sheet.saveHeight}px high`);
      if (visit.width >= 768) assert.ok(sheet.saveWidth >= 160 && sheet.saveWidth <= 240, `${at}: Save is ${sheet.saveWidth}px wide`);
      assert.ok(sheet.panel.left >= 0 && sheet.panel.right <= sheet.innerWidth && sheet.panel.top >= 0 && sheet.panel.bottom <= sheet.innerHeight + 0.5, `${at}: the sheet is inside the screen`);
      assert.ok(sheet.inside && sheet.panel.sw <= sheet.panel.cw && sheet.scrollWidth <= sheet.innerWidth, `${at}: nothing overflows`);

      // The field has the focus with its amount selected, so typing replaces it.
      await app.evaluate(`document.querySelector("[data-signature-amount-form] input").select()`);
      await app.type("120");
      await app.evaluate(`document.querySelector("[data-signature-amount-save]").click()`);
      await waitFor(() => app.evaluate(`!document.querySelector("[data-signature-amount-form]") && document.querySelector("[data-signature-amount-value]")?.textContent === "₵120.00"`), `${at}: the sheet closes and the row shows the new amount`);

      // Emptied and saved: never ask.
      await app.evaluate(`document.querySelector("[data-signature-amount-row] > button").click()`);
      await waitFor(() => app.evaluate(SIGNATURE_SHEET), `${at}: the sheet again`);
      await app.evaluate(`(() => { const input = document.querySelector("[data-signature-amount-form] input"); input.focus(); input.select(); document.execCommand("delete"); })()`);
      await app.evaluate(`document.querySelector("[data-signature-amount-save]").click()`);
      const never = await waitFor(async () => { const r = await app.evaluate(`!document.querySelector("[data-signature-amount-form]") && ${SIGNATURE_ROW}`); return r?.value === "Never" && r; }, `${at}: the row reads Never`);
      checkRow(never, `${at} Never`);
      await shot(app, `sigfix-never-${visit.width}`);
    }
  });
});

const VISITS = [
  { width: 340, height: 760, settings: ["menu:open", "^Settings"] },
  { width: 768, height: 1024, settings: ["^Settings$"] },
  { width: 1280, height: 800, settings: ["^Settings$"] }
];

test("47 Salespersons must add items in Edge at 340, 768 and 1280: pilot and Free owner, with and without items", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV, eachLoad: WATCH }, async (app) => {
    for (const visit of VISITS) {
      for (const seed of Object.keys(SEEDS)) {
        const at = `${visit.width}px ${seed}`;
        await app.open(seed, visit.width, visit.height);
        await app.steps(visit.settings);
        const empty = seed.endsWith("Empty");
        // ITEM 46: the helper line always says what the switch does; with no item the reason “Add items first.”
        // is its own line under the row, tied to the switch.
        const helper = "A salesperson cannot sell by amount only. You still can.";
        // The row comes with its own file and once the setting and the items are read: wait for it, then it must be right at once.
        // On pilot also for the profit switch above it, which is drawn once its own saved value is read.
        const row = await waitFor(async () => { const r = await app.evaluate(ROW); return r?.help === helper && (r.profit || !seed.startsWith("pilot")) && r; }, `${at}: the row with “${helper}”`);
        assert.equal(row.disabled, empty, `${at}: disabled only without items`);
        const on = seed.endsWith("On");
        const why = await app.evaluate(`(() => { const input = document.getElementById("settings-require-items"); const reason = document.getElementById("settings-require-items-why"); if (!reason) return null; const r = reason.getBoundingClientRect(); return { text: reason.innerText.trim(), tied: input.getAttribute("aria-describedby").includes("settings-require-items-why"), visible: Boolean(reason.offsetParent), left: r.left, right: r.right, below: r.top >= input.closest("label").getBoundingClientRect().bottom - 0.5, size: getComputedStyle(reason).fontSize }; })()`);
        if (empty) {
          assert.ok(why, `${at}: the reason line exists`);
          assert.equal(why.text, "Add items first.", `${at}: the reason words`);
          assert.ok(why.tied && why.visible && why.below, `${at}: tied, visible and under the row`);
          // Helper lines are 13px (wide_v2, 23 Dec 2026).
          assert.equal(why.size, "13px", `${at}: helper size`);
          assert.ok(why.left >= 0 && why.right <= row.innerWidth, `${at}: inside the screen`);
        } else {
          assert.equal(why, null, `${at}: no reason line with an item`);
        }
        assert.equal(row.checked, on, `${at}: off by default, on when it was saved on`);
        assert.deepEqual(await app.evaluate("window.__drawn"), [empty ? "disabled off with the reason" : on ? "enabled on" : "enabled off"], `${at}: never drawn in another state`);
        assert.equal(row.profit, seed.startsWith("pilot"), `${at}: the profit switch only on pilot`);
        // A divider only between the two switches (Free has one row, so no line above it).
        if (row.profit) {
          assert.match(row.line, /^1px /, `${at}: a thin line between the two switches (${row.line})`);
          assert.equal(row.line, row.cardLine, `${at}: the same line as the other Settings cards`);
        }
        assert.equal(row.lastRowLine, "0px", `${at}: no line under the last row`);
        // At 13px (wide_v2, 23 Dec 2026) two lines everywhere; at 17px it took three at 340 and at 768.
        const maxLines = 2;
        assert.ok(row.helpLines <= maxLines, `${at}: helper fits in ${maxLines} lines (${row.helpLines}, row ${row.rowRight - row.rowLeft}px)`);
        assert.equal(row.helpClipped, false, `${at}: helper not clipped`);
        assert.ok(row.rowHeight >= 48, `${at}: row is a 48px target (${row.rowHeight})`);
        assert.ok(row.rowLeft >= 0 && row.rowRight <= row.innerWidth && row.trackRight <= row.rowRight + 0.5, `${at}: row and switch inside the screen`);
        assert.ok(row.scrollWidth <= row.innerWidth, `${at}: no sideways scroll`);
      }
    }
  });
});
