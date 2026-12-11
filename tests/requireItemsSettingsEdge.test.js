import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.sell_items_first 4 on 47 in real Edge: the owner's “Salespeople must add items” row
// (switch, helper, and the disabled reason “Add items first.” with no item) at 340px and on the wide
// Settings pane, on the pilot plan and on Free (where it is the only Preferences row). Nothing
// overflows and the row is a 48px target.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const FREE = ALL.filter((name) => !["view_reports", "view_profit", "set_costs"].includes(name));
const owner = (caps, plan) => `await rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ${JSON.stringify(caps)}, limits: { max_salespersons: 1, max_shops: 1 }, planId: "${plan}" }, { replace: true });`;
const ITEM = `await createProduct({ name: "Sugar", pricePesewas: 800 });`;

const SEEDS = {
  pilotItems: `const shopId = await openFreshShop(); ${ITEM} ${owner(ALL, "pilot")}`,
  pilotEmpty: `const shopId = await openFreshShop(); ${owner(ALL, "pilot")}`,
  freeItems: `const shopId = await openFreshShop(); ${ITEM} ${owner(FREE, "free")}`,
  freeEmpty: `const shopId = await openFreshShop(); ${owner(FREE, "free")}`
};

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
    trackRight: box(track).right, profit: !!document.getElementById("settings-profit")
  };
})()`;

const VISITS = [
  { width: 340, height: 760, settings: ["^Open menu$", "^Settings"] },
  { width: 768, height: 1024, settings: ["^Settings$"] },
  { width: 1280, height: 800, settings: ["^Settings$"] }
];

test("47 Salespeople must add items in Edge at 340, 768 and 1280: pilot and Free owner, with and without items", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const visit of VISITS) {
      for (const seed of Object.keys(SEEDS)) {
        const at = `${visit.width}px ${seed}`;
        await app.open(seed, visit.width, visit.height);
        await app.steps(visit.settings);
        const empty = seed.endsWith("Empty");
        const helper = empty ? "Add items first." : "A salesperson cannot sell by amount only. You still can.";
        // The item count loads after the row: wait for the helper this shop should show.
        const row = await waitFor(async () => { const r = await app.evaluate(ROW); return r?.help === helper && r; }, `${at}: the row with “${helper}”`);
        assert.equal(row.disabled, empty, `${at}: disabled only without items`);
        assert.equal(row.checked, false, `${at}: off by default`);
        assert.equal(row.profit, seed.startsWith("pilot"), `${at}: the profit switch only on pilot`);
        // Two lines at 340 and on the wide pane; the 768 rail pane is 288px, where it wraps to three.
        const maxLines = visit.width === 768 ? 3 : 2;
        assert.ok(row.helpLines <= maxLines, `${at}: helper fits in ${maxLines} lines (${row.helpLines}, row ${row.rowRight - row.rowLeft}px)`);
        assert.equal(row.helpClipped, false, `${at}: helper not clipped`);
        assert.ok(row.rowHeight >= 48, `${at}: row is a 48px target (${row.rowHeight})`);
        assert.ok(row.rowLeft >= 0 && row.rowRight <= row.innerWidth && row.trackRight <= row.rowRight + 0.5, `${at}: row and switch inside the screen`);
        assert.ok(row.scrollWidth <= row.innerWidth, `${at}: no sideways scroll`);
      }
    }
  });
});
