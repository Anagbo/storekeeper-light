import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// SLOW tier. rules_global.owed_redesign, COLLECT SHEET: the 'Owes {amount}' line and the due or late tag are on
// ONE ROW (12px gap, centred together); the tag drops under only when it does not fit; nothing overflows.
// SHOTS=<folder> keeps pictures at 340.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const due = (days) => `new Date(Date.now() + ${days} * 86400000).toISOString().slice(0, 10)`;
const seed = (amount, days) => `await setPreference("posSetupCompleted", true); await recordCreditSale({ name: "Ama", phone: "0244123456", amountPesewas: ${amount}, dueDate: ${days === null ? '""' : due(days)}, now: Date.now() - 86400000 * 40 });`;
const SEEDS = { soon: seed(1750, 6), late: seed(1750, -5), nodate: seed(1750, null), large: seed(123456789, 6), huge: seed(99999999999999, -5) };

const ROW = `(() => {
  const row = document.querySelector("[data-collect-owes-row]");
  if (!row || document.fonts.status !== "loaded") return null;
  const owes = row.querySelector("[data-collect-owes]");
  const tag = row.querySelector("[data-status-tag]");
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, h: r.height }; };
  const words = document.createRange();
  words.selectNodeContents(owes);
  const text = words.getBoundingClientRect();
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth, row: box(row), rowOverflow: row.scrollWidth - row.clientWidth,
    owes: box(owes), textRight: text.right, owesLines: Math.round(owes.getBoundingClientRect().height / parseFloat(getComputedStyle(owes).lineHeight)),
    owesSize: parseFloat(getComputedStyle(owes).fontSize), tag: tag && { ...box(tag), text: tag.textContent.trim(), cut: tag.scrollWidth > tag.clientWidth + 0.5 }
  };
})()`;

async function openSheet(app, name, width, height) {
  await app.open(name, width, height);
  await app.tab("Owed");
  const wide = width >= 768;
  await waitFor(() => app.evaluate(`!!document.querySelector("main [data-owed-summary]") && [...document.querySelectorAll("main button")].some((b) => /^Collect( from Ama)?$/.test(b.getAttribute("aria-label") || b.textContent.trim()))`), `${width}px: the Owed list`);
  await app.click(wide ? "^Collect$" : "^Collect from Ama$");
  return waitFor(() => app.evaluate(ROW), `${width}px: the Collect sheet`);
}

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

function checkInside(at, m) {
  assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll (${m.scrollWidth})`);
  assert.ok(m.rowOverflow <= 0, `${at}: the row does not overflow (${m.rowOverflow})`);
  assert.equal(m.owesLines, 1, `${at}: the owes text on one line`);
  assert.ok(m.textRight <= m.row.r + 0.5, `${at}: the owes text not cut`);
  assert.ok(!m.tag.cut && m.tag.l >= m.row.l - 0.5 && m.tag.r <= m.row.r + 0.5, `${at}: the tag inside the row (${m.tag.r} of ${m.row.r})`);
  assert.ok(m.owesSize >= 17, `${at}: the owes line 17px (${m.owesSize})`);
}

function checkSameRow(at, m) {
  const centre = (box) => (box.t + box.b) / 2;
  assert.ok(Math.abs(centre(m.owes) - centre(m.tag)) <= 2, `${at}: owes and tag centred on one row (${centre(m.owes)} and ${centre(m.tag)})`);
  assert.ok(Math.abs(m.tag.l - m.owes.r - 12) <= 1, `${at}: 12px gap (${m.tag.l - m.owes.r})`);
}

test("Collect sheet at 340, 360 and 800: the owes text and the tag share one row", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [360, 740], [800, 1000]]) {
      // A debt without a date has no tag at all (21 Dec 2026): the owes line stands alone.
      const bare = await openSheet(app, "nodate", width, height);
      assert.equal(bare.tag, null, `${width}px nodate: no tag`);
      assert.equal(await app.evaluate(`document.body.textContent.includes("Due date not set")`), false, `${width}px nodate: no "Due date not set"`);
      assert.ok(bare.row.h <= bare.owes.h + 0.5, `${width}px nodate: no empty space in the row (${bare.row.h} and ${bare.owes.h})`);
      if (width === 340) await shot(app, "collect-340-nodate");
      for (const [name, words] of [["soon", /^Due in [56] days$/], ["late", /^Late by [456] days$/]]) {
        const at = `${width}px ${name}`;
        const m = await openSheet(app, name, width, height);
        assert.match(m.tag.text, words, at);
        checkInside(at, m);
        checkSameRow(at, m);
        if (width === 340) await shot(app, `collect-340-${name}`);
      }
      // A very large amount: nothing overflows; the tag may wrap under.
      const at = `${width}px large`;
      const m = await openSheet(app, "large", width, height);
      checkInside(at, m);
      if (width === 340) await shot(app, "collect-340-large");
    }
    // An amount too long to share the row at 340: the tag drops under it.
    const m = await openSheet(app, "huge", 340, 740);
    checkInside("340px huge", m);
    assert.ok(m.tag.t >= m.owes.b - 0.5, `340px huge: the tag under the owes line (${m.tag.t} and ${m.owes.b})`);
    await shot(app, "collect-340-huge");
  });
});
