import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { GOOD_LAYOUT, layoutOf, openWalk, sizeName, SIZES } from "./helpers/roleWalk.js";

// 24 wide: a row that opens its sale is ONE target, the whole row, 48px or taller, at every wide size, with 1, 6 and
// 40 rows and long names; the keyboard reaches it and Enter opens the sale. WIDE_ROWS_SHOTS_DIR=<folder> takes pictures.
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.WIDE_ROWS_SHOTS_DIR || "";
const WIDE = SIZES.filter(([width]) => width >= 768);
const PERSON = "Nana Akosua Agyeiwaa Boatemaa Owusu-Ansah";
const SUPPLIER = "Mensah and Sons Wholesale Provisions Limited";

// `cash` cash sales, one after the other in the last 40 minutes of today, then (long) a debt and stock bought on credit.
const seed = (cash, long) => `
  await setPreference("posSetupCompleted", true);
  const start = Math.max(new Date().setHours(0, 0, 0, 0), Date.now() - 40 * 60_000);
  const step = Math.floor((Date.now() - start) / 60);
  for (let i = 0; i < ${cash}; i += 1) await recordCashSale({ amountPesewas: i === 0 ? 123_456_700 : 500 + i * 100, now: start + i * step });
  if (${long}) {
    await recordCreditSale({ name: ${JSON.stringify(PERSON)}, amountPesewas: 12_345_600, now: start + 45 * step });
    await recordExpense({ amountPesewas: 90_000, paidAmountPesewas: 10_000, paidWith: "cash", category: "stock", newSupplier: { name: ${JSON.stringify(SUPPLIER)} }, now: start + 46 * step });
  }`;
const SHOPS = [["one", 1, 1], ["six", 4, 6], ["forty", 38, 40]];
const SEEDS = { one: seed(1, false), six: seed(4, true), forty: seed(38, true) };

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

const press = (app, selector, what) => waitFor(() => app.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`), what);
const drawn = (app) => app.evaluate(`document.querySelectorAll("[data-wide-row]").length`);

async function to24(app, shop, size) {
  await openWalk(app, shop, size);
  await press(app, '[data-side-row="TodaysTransactions"]', "the Today row");
  await waitFor(async () => (await drawn(app)) > 0, "24's rows");
  await sleep(300);
}

// Each row that opens its sale: the button against its row, and what a finger hits at the left, middle and right.
const ROWS = `[...document.querySelectorAll("[data-wide-row]")].map((row) => {
  row.scrollIntoView({ block: "center" });
  const button = row.querySelector("[data-row-open]"), r = row.getBoundingClientRect();
  if (!button) return { open: false };
  const b = button.getBoundingClientRect();
  const hits = [r.left + 20, r.left + r.width / 2, r.right - 20].map((x) => document.elementFromPoint(x, r.top + r.height / 2) === button);
  // The words themselves: a range over a whole cell would count the button's box too.
  const top = (cell) => { const range = document.createRange(); range.selectNodeContents(document.createTreeWalker(row.querySelector(cell), NodeFilter.SHOW_TEXT).nextNode()); return range.getClientRects()[0].top; };
  return { open: true, height: b.height, row: r.height, off: Math.max(Math.abs(b.left - r.left), Math.abs(b.right - r.right), Math.abs(b.top - r.top), Math.abs(b.bottom - r.bottom)), hits, line: Math.abs(top("td time") - top('[data-cell="what"]')) };
})`;

// The tiles of the summary fill each of their lines: no box stands alone beside an empty half (rule 2).
const TILES = `(() => {
  const tiles = [...document.querySelectorAll("[data-summary]")], all = tiles[0].parentElement.getBoundingClientRect(), lines = {};
  for (const tile of tiles) { const r = tile.getBoundingClientRect(); (lines[Math.round(r.top)] ??= []).push(r); }
  return Object.values(lines).map((line) => Math.round(all.right - Math.max(...line.map((r) => r.right))));
})()`;

for (const size of WIDE) {
  test(`24 at ${sizeName(size)}: a row that opens its sale is one target, the whole row, 48px or taller`, { skip: SKIP, timeout: 600_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
      const name = sizeName(size).replace(" ", "-");
      for (const [shop, cash, records] of SHOPS) {
        const at = `${name} ${shop}`;
        await to24(app, shop, size);
        assert.equal(await drawn(app), Math.min(records, 5), `${at}: five rows first`);
        await shot(app, `24-${shop}-${name}`);
        await waitFor(() => app.evaluate(`(() => { const b = document.querySelector("[data-show-more]"); b?.click(); return !b; })()`), `${at}: every row shows`);
        const rows = await app.evaluate(ROWS);
        assert.equal(rows.length, records, `${at}: every record`);
        const open = rows.filter((row) => row.open);
        assert.equal(open.length, cash, `${at}: every cash sale opens`);
        for (const row of open) {
          assert.ok(row.height >= 47.5, `${at}: the control is 48px or taller (${row.height})`);
          assert.ok(row.off <= 1.5, `${at}: the control is the whole row (${row.off}px off, row ${row.row})`);
          assert.deepEqual(row.hits, [true, true, true], `${at}: the left, the middle and the right are the control's`);
          assert.ok(row.line <= 1.5, `${at}: the title stays on the line of the time (${row.line})`);
        }
        assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, `${at}: nothing sticks out or is cut`);
        assert.deepEqual((await app.evaluate(TILES)).filter((gap) => gap > 1), [], `${at}: the summary tiles fill their lines`);
        if (shop === "forty") {
          await app.evaluate(`document.querySelector("[data-wide-total]").scrollIntoView({ block: "end" }), true`);
          await sleep(200);
          await shot(app, `24-forty-end-${name}`);
        }
      }
      // The keyboard: Tab from one row's control to the next, the outline shows, Enter opens that sale.
      await to24(app, "six", size);
      await app.evaluate(`document.querySelector("[data-row-open]").focus(), true`);
      for (const type of ["keyDown", "keyUp"]) await app.send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      const focus = await app.evaluate(`(() => { const all = [...document.querySelectorAll("[data-row-open]")]; return { index: all.indexOf(document.activeElement), outline: getComputedStyle(document.activeElement).outlineStyle }; })()`);
      assert.deepEqual(focus, { index: 1, outline: "solid" }, `${name}: Tab goes to the next row, outlined`);
      await shot(app, `24-six-focus-${name}`);
      for (const type of ["keyDown", "keyUp"]) await app.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" && { text: "\r" }) });
      await app.shows("Copy receipt");
    });
  });
}
