import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// SLOW tier. rules_global.owed_redesign, CUSTOMER CARDS, phone: on the Owed list the tag is on the name's row,
// 12px after the name, centred with it and the amount; a long name sends it under. Nothing overflows and the
// amount stays at the right, never under the name. SHOTS=<folder> keeps pictures at 340.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const due = (days) => `new Date(Date.now() + ${days} * 86400000).toISOString().slice(0, 10)`;
const sale = (name, amount, days) => `await recordCreditSale({ name: ${JSON.stringify(name)}, phone: "0244123456", amountPesewas: ${amount}, dueDate: ${days === null ? '""' : due(days)}, now: Date.now() - 86400000 * 40 });`;
const LONG = "Nana Akosua Frimpomaa Asamoah-Boateng";
const head = `await setPreference("posSetupCompleted", true);`;
const SEEDS = { owed: `${head} ${sale("Ama", 1750, -5)} ${sale("Yaw", 2000, null)} ${sale(LONG, 123456789, 6)}`, home: `${head} ${sale("Ama", 1750, 6)}` };

const HOME = `(() => {
  const row = document.querySelector("[data-owed-card] [data-person-open]");
  const tag = row?.querySelector("[data-status-tag]");
  if (!tag || document.fonts.status !== "loaded") return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
  return { innerWidth, scrollWidth: document.documentElement.scrollWidth, text: tag.textContent.trim(),
    nameBox: box(row.querySelector("[data-party-name]")), tag: box(tag), amount: box(row.querySelector("[data-party-amount]")) };
})()`;

test("Home's Collect first card at 340: name, tag and amount on one row", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("home", 340, 740);
    await app.toHome();
    await app.shows("^Collect");
    await sleep(300);
    const m = await waitFor(() => app.evaluate(HOME), "340px: the Collect first card");
    const centre = (box) => (box.t + box.b) / 2;
    assert.match(m.text, /^Due in [56] days$/);
    assert.ok(m.scrollWidth <= m.innerWidth, "no sideways scroll");
    assert.ok(Math.abs(centre(m.nameBox) - centre(m.tag)) <= 2, `name and tag centred on one row (${centre(m.nameBox)} and ${centre(m.tag)})`);
    assert.ok(Math.abs(centre(m.amount) - centre(m.tag)) <= 2, "the amount centred with them");
    assert.ok(Math.abs(m.tag.l - m.nameBox.r - 12) <= 1, `12px gap (${m.tag.l - m.nameBox.r})`);
    assert.ok(m.tag.r <= m.amount.l + 0.5, "the tag clear of the amount");
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await app.evaluate(`document.querySelector("[data-owed-card]").scrollIntoView({ block: "center" }), true`);
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(SHOTS, "home-collect-first-340.png"), Buffer.from(data, "base64"));
    }
  });
});

const CARDS = `(() => {
  const rows = [...document.querySelectorAll("main [data-person-open]")];
  if (rows.length !== 3 || document.fonts.status !== "loaded") return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    rows: rows.map((row) => {
      const name = row.querySelector("[data-party-name]");
      const tag = row.querySelector("[data-status-tag]");
      return { name: name.textContent, row: box(row), nameBox: box(name), amount: box(row.querySelector("[data-party-amount]")),
        tag: tag && { ...box(tag), cut: tag.scrollWidth > tag.clientWidth + 0.5 } };
    })
  };
})()`;

test("Owed list at 340, 360 and 800: the tag shares the name's row; a long name sends it under", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [360, 740], [800, 1000]]) {
      await app.open("owed", width, height);
      await app.tab("Owed");
      // From 768px the list is the wide column (name with the tag below), which this item leaves as it is.
      if (width >= 768) {
        await waitFor(() => app.evaluate(`document.querySelectorAll("main [data-owed-row]").length === 3`), `${width}px: the wide list`);
        assert.ok(await app.evaluate(`document.documentElement.scrollWidth <= innerWidth`), `${width}px: no sideways scroll`);
        continue;
      }
      await sleep(300);
      const m = await waitFor(() => app.evaluate(CARDS), `${width}px: the Owed cards`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${width}px: no sideways scroll`);
      const centre = (box) => (box.t + box.b) / 2;
      for (const row of m.rows) {
        const at = `${width}px ${row.name.slice(0, 12)}`;
        assert.ok(Math.abs(row.amount.r - row.row.r) <= 17, `${at}: the amount at the right`);
        assert.ok(row.nameBox.r <= row.amount.l + 0.5, `${at}: the amount beside the name, never under it`);
        if (row.tag) assert.ok(!row.tag.cut && row.tag.l >= row.row.l - 0.5 && row.tag.r <= row.row.r + 0.5 && (row.tag.r <= row.amount.l + 0.5 || row.tag.t >= row.amount.b - 0.5), `${at}: the tag whole, never over the amount`);
      }
      const ama = m.rows.find((row) => row.name === "Ama");
      assert.ok(Math.abs(centre(ama.nameBox) - centre(ama.tag)) <= 2, `${width}px: name and tag centred on one row`);
      assert.ok(Math.abs(centre(ama.amount) - centre(ama.tag)) <= 2, `${width}px: the amount centred with them`);
      assert.ok(Math.abs(ama.tag.l - ama.nameBox.r - 12) <= 1, `${width}px: 12px gap (${ama.tag.l - ama.nameBox.r})`);
      assert.equal(m.rows.find((row) => row.name === "Yaw").tag, null, `${width}px: no date, no tag`);
      const long = m.rows.find((row) => row.name === LONG);
      assert.ok(long.tag.t >= long.nameBox.b - 0.5, `${width}px: the long name sends the tag under`);
      if (SHOTS && width === 340) {
        mkdirSync(SHOTS, { recursive: true });
        const { data } = await app.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(join(SHOTS, "owed-340-name-row.png"), Buffer.from(data, "base64"));
      }
    }
  });
});
