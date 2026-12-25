import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// SLOW tier. rules_global.owed_redesign (20 Dec 2026) in real Edge at 340, 800 and 1280: the Owed list (summary
// card with Add debt inside, three count tiles in one row, customer cards, a tap opens the person, each tile
// filters) and the Collect sheet (option cards with the selected look, Received 56px). Hide amounts: the Owed
// list and the sheet are not among the hidden figures (rules_global.hide_amounts: Home and My money only), so
// with it on they show the same amounts and counts. SHOTS=<folder> keeps pictures at 340 and 1280.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const due = (days) => `new Date(Date.now() + ${days} * 86400000).toISOString().slice(0, 10)`;
const sale = (name, amount, days, phone = "") => `await recordCreditSale({ name: ${JSON.stringify(name)}, phone: ${JSON.stringify(phone)}, amountPesewas: ${amount}, dueDate: ${due(days)}, now: Date.now() - 86400000 * 40 });`;
const PEOPLE = `${sale("Ama", 8000, -3, "0244123456")} ${sale("Esi Akosua Frimpomaa Asamoah-Boateng", 1234500, 2)} ${sale("Kofi", 3000, 15, "0201112222")} ${sale("Yaw", 2000, 30)}`;
const head = `await setPreference("posSetupCompleted", true);`;
const SEEDS = { owed: `${head} ${PEOPLE}`, hidden: `${head} await setPreference("hideAmounts", true); ${PEOPLE}` };
const SIZES = [[340, 740], [800, 1000], [1280, 800]];

function shot(app, name) {
  if (!SHOTS) return Promise.resolve();
  mkdirSync(SHOTS, { recursive: true });
  return app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true }).then(({ data }) => writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64")));
}

const LIST = `(() => {
  const summary = document.querySelector("main [data-owed-summary]");
  const tiles = [...document.querySelectorAll("main [data-owed-tiles] [role=tab]")];
  const cards = [...document.querySelectorAll("main [data-owed-person]")];
  if (!summary || tiles.length !== 3 || !cards.length || document.fonts.status !== "loaded") return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
  const cs = (el) => getComputedStyle(el);
  const add = [...summary.querySelectorAll("button")].find((b) => /Add debt/.test(b.textContent));
  const pad = parseFloat(cs(summary).paddingLeft) + parseFloat(cs(summary).paddingRight);
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    summary: box(summary), summaryInner: summary.clientWidth - pad,
    add: add && box(add), addOutside: [...document.querySelectorAll("main button")].filter((b) => /Add debt/.test(b.textContent) && !summary.contains(b)).length,
    tiles: tiles.map((tile) => {
      const label = tile.querySelector("[data-owed-filter-label]");
      return { name: tile.getAttribute("aria-label"), selected: tile.getAttribute("aria-selected"), count: tile.querySelector("[data-owed-filter-count]")?.textContent ?? null,
        ...box(tile), labelBox: box(label), labelSize: parseFloat(cs(label).fontSize), cut: label.scrollWidth > label.clientWidth + 0.5 || tile.scrollWidth > tile.clientWidth + 0.5,
        tick: !!tile.querySelector("[data-chip-tick]"), border: cs(tile).borderTopWidth,
        line: parseFloat(cs(tile).borderTopWidth) + Number((/0px 0px 0px (\\d+)px inset/.exec(cs(tile).boxShadow) || [0, 0])[1]) };
    }),
    cards: cards.map((card) => {
      const name = card.querySelector("[data-party-name]");
      const amount = card.querySelector("[data-party-amount]");
      const tag = card.querySelector("[data-party-tag]");
      const nameRight = Math.max(...[...name.getClientRects()].map((r) => r.right));
      return { name: name.textContent, amount: amount.textContent, tag: tag?.textContent ?? "", red: !!card.querySelector("[data-status-tag=red]"), ...box(card), amountBox: box(amount), nameRight, nameTop: box(name).t };
    })
  };
})()`;

const SHEET = `(() => {
  const choices = document.querySelector("[data-collect-choices]");
  const main = document.querySelector("[data-collect-main]");
  if (!choices || !main) return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
  const cs = (el) => getComputedStyle(el);
  const heading = choices.querySelector("legend h3");
  const column = main.parentElement;
  return {
    heading: heading && { text: heading.textContent, size: parseFloat(cs(heading).fontSize) },
    choices: box(choices),
    cards: [...choices.querySelectorAll("[data-option-card]")].map((card) => ({ label: card.querySelector("[data-option-label]").textContent, pressed: card.getAttribute("aria-pressed"), ...box(card),
      border: cs(card).borderTopWidth, line: parseFloat(cs(card).borderTopWidth) + Number((/0px 0px 0px (\\d+)px inset/.exec(cs(card).boxShadow) || [0, 0])[1]), borderColour:cs(card).borderTopColor, fill: cs(card).backgroundColor, tick: !!card.querySelector("[data-option-tick]"),
      tickRight: card.querySelector("[data-option-tick]") ? box(card).r - box(card.querySelector("[data-option-tick]")).r : null, labelSize: parseFloat(cs(card.querySelector("[data-option-label]")).fontSize) })),
    main: { text: main.textContent.trim(), ...box(main) }, column: { w: column.clientWidth - parseFloat(cs(column).paddingLeft) - parseFloat(cs(column).paddingRight) },
    scrollWidth: document.documentElement.scrollWidth, innerWidth
  };
})()`;

async function openOwed(app, seed, width, height) {
  await app.open(seed, width, height);
  await app.tab("Owed");
  return waitFor(() => app.evaluate(LIST), `${width}px: the Owed list`);
}

async function pickTile(app, label) {
  await app.evaluate(`[...document.querySelectorAll("main [data-owed-tiles] [role=tab]")].find((t) => t.getAttribute("aria-label") === ${JSON.stringify(label)}).click(), true`);
  await sleep(200);
  return waitFor(() => app.evaluate(`(() => { const t = [...document.querySelectorAll("main [data-owed-tiles] [role=tab]")].find((t) => t.getAttribute("aria-label") === ${JSON.stringify(label)}); return t?.getAttribute("aria-selected") === "true" ? ${LIST} : null; })()`), `${label} selected`);
}

function checkList(at, m, wide) {
  assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll (${m.scrollWidth})`);
  // 1 Summary card with Add debt inside: 56px, the card's full width on the phone, 240px at most on wide.
  assert.ok(m.add, `${at}: Add debt in the summary card`);
  assert.equal(m.addOutside, 0, `${at}: no Add debt outside the summary card`);
  assert.ok(m.add.l >= m.summary.l - 0.5 && m.add.r <= m.summary.r + 0.5 && m.add.t >= m.summary.t - 0.5 && m.add.b <= m.summary.b + 0.5, `${at}: Add debt drawn inside the card`);
  assert.ok(m.add.h >= 55.5, `${at}: Add debt 56px (${m.add.h})`);
  if (wide) assert.ok(m.add.w <= 240.5, `${at}: Add debt 240px at most (${m.add.w})`);
  else assert.ok(Math.abs(m.add.w - m.summaryInner) <= 1, `${at}: Add debt the card's full width (${m.add.w} of ${m.summaryInner})`);
  // 2 Three tiles in one row, 56px or taller, labels 17px, never cut off; one selected with the tick.
  assert.deepEqual(m.tiles.map((t) => t.name), ["All", "Late", "Due soon"]);
  assert.ok(m.tiles.every((t) => Math.abs(t.t - m.tiles[0].t) < 1), `${at}: the three tiles in one row`);
  for (const t of m.tiles) {
    assert.ok(t.h >= 55.5, `${at}: ${t.name} 56px or taller (${t.h})`);
    assert.ok(!t.cut && t.labelBox.l >= t.l - 0.5 && t.labelBox.r <= t.r + 0.5, `${at}: ${t.name} not cut off`);
    assert.ok(t.labelSize >= 17, `${at}: ${t.name} label 17px or larger (${t.labelSize})`);
    assert.equal(t.tick, t.selected === "true", `${at}: ${t.name} tick only when selected`);
    // sweep_30b point 3: the chosen 2px line is the 1px border plus 1px inside it, so nothing moves.
    assert.equal(t.border, "1px", `${at}: ${t.name} border`);
    assert.equal(t.line, t.selected === "true" ? 2 : 1, `${at}: ${t.name} line`);
    assert.ok(t.r <= m.innerWidth, `${at}: ${t.name} inside the screen`);
  }
  // 3 Customer cards: name left, amount at the right on the name's line, inside the card; Late only on the late card.
  for (const c of m.cards) {
    assert.ok(c.amountBox.l >= c.nameRight - 0.5 && c.amountBox.r <= c.r + 0.5, `${at}: ${c.name}: the amount at the right`);
    assert.ok(c.amountBox.t <= c.nameTop + 16, `${at}: ${c.name}: the amount on the name's line`);
    assert.ok(c.r <= m.innerWidth + 0.5, `${at}: ${c.name}: inside the screen`);
    assert.equal(/^Late/.test(c.tag), c.name === "Ama", `${at}: ${c.name}: ${c.tag}`);
    assert.equal(c.red, c.name === "Ama", `${at}: ${c.name}: the late colour only when late`);
  }
  // The seed's due dates are UTC days, so the count may be one off the local day: the pattern, not the number.
  const ama = m.cards.find((c) => c.name === "Ama");
  const esi = m.cards.find((c) => c.name.startsWith("Esi"));
  if (ama) assert.match(ama.tag, /^Late [2-4] days$/, `${at}: Late {n} days`);
  if (esi) assert.match(esi.tag, /^Due (tomorrow|in [23] days)$/, `${at}: due soon keeps its words`);
}

test("Owed list at 340, 800 and 1280: summary with Add debt, three tiles, cards, filters, a tap opens the person", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = `${width}px`;
      const wide = width >= 768;
      const m = await openOwed(app, "owed", width, height);
      checkList(at, m, wide);
      assert.deepEqual(m.tiles.map((t) => t.count), ["4", "1", "1"], `${at}: counts`);
      if (width !== 800) await shot(app, `owed-list-${width}`);
      // Each tile filters: the cards listed are the tile's count.
      for (const label of ["Late", "Due soon", "All"]) {
        const f = await pickTile(app, label);
        const count = Number(f.tiles.find((t) => t.name === label).count);
        assert.equal(f.cards.length, count, `${at} ${label}: ${count} cards`);
        checkList(`${at} ${label}`, f, wide);
      }
      // A tap opens the person: the phone opens 43/29, wide shows them in the pane.
      if (wide) {
        await app.evaluate(`[...document.querySelectorAll("main [data-owed-row]")].find((b) => /Kofi/.test(b.textContent)).click(), true`);
        await waitFor(() => app.evaluate(`document.querySelector("[data-owed-detail]")?.getAttribute("aria-label") === "Kofi" && [...document.querySelectorAll("[data-owed-row]")].find((b) => /Kofi/.test(b.textContent))?.getAttribute("aria-current") === "true"`), `${at}: Kofi in the pane`);
      } else {
        await app.evaluate(`[...document.querySelectorAll("main [data-person-open]")].find((b) => b.getAttribute("aria-label") === "Open Kofi’s details").click(), true`);
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-row=debtor-actions]") && !document.querySelector("[data-owed-summary]")`), `${at}: Kofi's page`);
      }
    }
  });
});

test("Collect sheet at 340, 800 and 1280: option cards with the selected look, Received 56px; Hide amounts changes nothing here", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = `${width}px`;
      const wide = width >= 768;
      await openOwed(app, "owed", width, height);
      if (wide) await app.click("^Collect$");
      else await app.click("^Collect from Ama$");
      let s = await waitFor(() => app.evaluate(SHEET), `${at}: the Collect sheet`);
      assert.deepEqual(s.heading, { text: "How are they paying?", size: 20 }, `${at}: the 20px question heading`);
      assert.deepEqual(s.cards.map((c) => c.label), ["Cash", "MoMo", "Split payment"]);
      assert.ok(s.scrollWidth <= s.innerWidth, `${at}: no sideways scroll`);
      // Received 56px, the full width of the sheet and of the wide dialog (sweep_30b point 33, 23 Dec 2026; was 240px centred on wide).
      assert.ok(Math.abs(s.main.h - 56) < 0.6, `${at}: Received 56px (${s.main.h})`);
      assert.match(s.main.text, /Received$/);
      assert.ok(Math.abs(s.main.w - s.choices.w) <= 1, `${at}: Received the sheet's width (${s.main.w} of ${s.choices.w})`);
      for (const label of ["Cash", "MoMo", "Split payment"]) {
        if (label !== "Cash") {
          await app.evaluate(`[...document.querySelectorAll("[data-collect-choices] [data-option-card]")].find((c) => c.querySelector("[data-option-label]").textContent === ${JSON.stringify(label)}).click(), true`);
          s = await waitFor(() => app.evaluate(`(() => { const m = ${SHEET}; return m?.cards.find((c) => c.label === ${JSON.stringify(label)})?.pressed === "true" ? m : null; })()`), `${at}: ${label} selected`);
        }
        const selected = s.cards.find((c) => c.label === label);
        const others = s.cards.filter((c) => c.label !== label);
        assert.equal(selected.pressed, "true", `${at}: ${label} pressed`);
        // Owner, 25 Dec 2026: the chosen 2px line is the 1px border plus 1px inside it, as on the tiles, so nothing moves.
        for (const card of s.cards) assert.equal(card.border, "1px", `${at}: ${card.label} border`);
        assert.equal(selected.line, 2, `${at}: ${label} 2px line when selected`);
        assert.ok(selected.tick && selected.tickRight >= 0 && selected.tickRight <= 24, `${at}: ${label} the tick at the right (${selected.tickRight})`);
        assert.notEqual(selected.fill, "rgb(255, 255, 255)", `${at}: ${label} the light fill`);
        for (const other of others) {
          assert.ok(!other.tick && other.pressed === "false", `${at}: ${other.label} not selected while ${label} is`);
          assert.notEqual(other.borderColour, selected.borderColour, `${at}: ${other.label} outline, not the selected border`);
        }
        for (const card of s.cards) {
          assert.ok(card.h >= 55.5, `${at}: ${card.label} 56px or taller (${card.h})`);
          assert.ok(Math.abs(card.w - s.choices.w) <= 1, `${at}: ${card.label} full width`);
          assert.ok(card.labelSize >= 17, `${at}: ${card.label} 17px`);
        }
        if (width !== 800) await shot(app, `collect-${width}-${label.replace(/\s+/g, "-").toLowerCase()}`);
      }
      assert.match(s.main.text, /Next$/, `${at}: Next with Split payment (select first, unchanged)`);
    }
    // Hide amounts on: the Owed list and the sheet are not hidden figures, so every amount and count still shows.
    for (const [width, height] of [[340, 740], [1280, 800]]) {
      const at = `${width}px Hide amounts`;
      const m = await openOwed(app, "hidden", width, height);
      checkList(at, m, width >= 768);
      assert.deepEqual(m.tiles.map((t) => t.count), ["4", "1", "1"], `${at}: counts stay visible`);
      assert.ok(m.cards.every((c) => /\d/.test(c.amount)), `${at}: card amounts as before`);
      assert.equal(await app.evaluate(`document.querySelectorAll("main [data-hidden-amount]").length`), 0, `${at}: nothing masked on 32 (hide_amounts: Home and My money only)`);
    }
  });
});
