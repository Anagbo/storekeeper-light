import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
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
