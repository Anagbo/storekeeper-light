import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { SCREEN_SYMBOL } from "./helpers/money.js";

// My money (33, D7) in real Edge at 340 (phone), 768 and 1280 (wide): no sideways scroll, no label touching
// its amount (credit row gap 12px or more), no comparison text, the hero label follows the period, the link
// buttons are 48px or taller on wide and open screens 32 and 46, and hiding amounts covers the new total.
const SEEDS = { money: `await setPreference("posSetupCompleted", true);
  await recordCashSale({ amountPesewas: 1234500 });
  await recordCreditSale({ name: "Abena Konadu", phone: "0244123456", amountPesewas: 1234500, dueDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), now: Date.now() });
  await recordExpense({ amountPesewas: 1234500, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Kofi" }, paidWith: "cash", payBy: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) });` };

const UNREC = { money: `await setPreference("posSetupCompleted", true);
  await recordCashSale({ amountPesewas: 1234500 });
  await recordExpense({ amountPesewas: 10500, paidAmountPesewas: 10500, category: "stock", newSupplier: { name: "Kofi" } });` };

const TIE = `(() => {
  const hero = document.querySelector("[data-block=money-left] p:nth-of-type(2)").textContent.trim();
  const card = document.querySelector("[data-card=should-have-left]");
  return { hero, total: card.querySelector("[data-title-figure]").textContent.trim(), text: card.innerText };
})()`;

const MEASURE = `(() => {
  const rows = [...document.querySelectorAll("main [data-row]")].map((row) => {
    const [label, amount] = row.children;
    const l = label.getBoundingClientRect();
    const a = amount.getBoundingClientRect();
    return { name: row.getAttribute("data-row"), gap: a.left - l.right, labelRight: l.right, amountRight: a.right };
  });
  const links = [...document.querySelectorAll("main button")].filter((b) => /See (who|list)$/.test(b.textContent.replace(/\\s+/g, " ").trim())).map((b) => ({ height: b.getBoundingClientRect().height, text: b.textContent.trim() }));
  return {
    innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    rows,
    links,
    heroBox: (() => { const r = document.querySelector("[data-block=money-left]").getBoundingClientRect(); return { left: r.left, right: r.right, height: r.height }; })(),
    hero: (document.querySelector("[data-block=money-left] p") || {}).textContent || "",
    text: document.querySelector("main").innerText
  };
})()`;

const openMyMoney = async (app, width, height) => {
  await app.open("money", width, height);
  await (width < 768 ? app.menuRow("My money") : app.steps(["^My money$"]));
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-card=money-in]") && !!document.querySelector("[data-row=on-credit]")`), "My money with its rows");
  await sleep(300);
};

test("My money D7: fits, no comparison, hero follows the period, links, hidden amounts", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [768, 1024], [1024, 768], [1280, 800]]) {
      const at = `${width}px`;
      await openMyMoney(app, width, height);
      for (const [button, label] of [["^Today$", "Money left today"], ["^This week$", "Money left this week"], ["^This month$", "Money left this month"]]) {
        await app.click(button);
        await waitFor(() => app.evaluate(`document.querySelector("[data-block=money-left] p").textContent.trim() === ${JSON.stringify(label)}`), `${at}: ${label}`);
        const m = await app.evaluate(MEASURE);
        assert.ok(m.scrollWidth <= m.innerWidth, `${at} ${label}: no sideways scroll`);
        assert.doesNotMatch(m.text, /more than|less than/, `${at} ${label}: no comparison line`);
        assert.ok(m.heroBox.left >= 0 && m.heroBox.right <= m.innerWidth + 0.5 && m.heroBox.height > 0, `${at} ${label}: hero card is inside the screen`);
        for (const row of m.rows) assert.ok(row.gap >= 0, `${at} ${label}: ${row.name} label does not overlap its amount`);
      }
      await app.click("^Today$");
      await waitFor(() => app.evaluate(`document.querySelector("[data-block=money-left] p").textContent.trim() === "Money left today"`), `${at}: back on Today`);
      await sleep(200);
      const m = await app.evaluate(MEASURE);
      const credit = m.rows.find((row) => row.name === "on-credit");
      assert.ok(credit, `${at}: the credit row is shown`);
      assert.ok(credit.gap >= 12 - 0.5, `${at}: credit label is at least 12px from its amount (${credit.gap})`);
      assert.match(m.text, /Given on credit/);
      assert.match(m.text, /Where your money should be/);
      assert.equal(m.links.length, 2, `${at}: both link buttons`);
      if (width >= 768) for (const link of m.links) assert.ok(link.height >= 48, `${at}: ${link.text} is ${link.height}px high`);

      // Hide amounts: every figure, the new total included, becomes the fixed GH₵ •••• .
      await app.click("^Hide amounts$");
      await waitFor(() => app.evaluate(`!/${SCREEN_SYMBOL}\\s?[0-9]/.test(document.querySelector("main").innerText)`), `${at}: amounts hidden`);
      const hidden = await app.evaluate(`document.querySelector("[data-card=should-have-left]").innerText`);
      assert.match(hidden, /(?<!GH)₵ ••••/, `${at}: the Where your money should be total is hidden`);
      await app.click("^Show amounts$");

      // The link buttons (the whole card on the phone) open 32 and 46.
      for (const [link, heading] of [["See who$", /Still owed to you now/], ["See list$", /You owe suppliers/]]) {
        await openMyMoney(app, width, height);
        await app.click(link);
        await waitFor(() => app.evaluate(`!document.querySelector("[data-card=money-in]")`), `${at}: ${link} leaves My money`);
        await waitFor(() => app.evaluate(`document.querySelector("main").innerText`).then((text) => heading.test(text)), `${at}: ${link} opens its screen`);
      }
    }
  });
});

test("My money: the Where your money should be total equals the hero amount (This month with unrecorded spending, Today with none)", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: UNREC, env: ENV }, async (app) => {
    await openMyMoney(app, 1280, 800).catch(async () => { await app.open("money", 1280, 800); await app.steps(["^My money$"]); await sleep(500); });
    await app.click("^This month$");
    await waitFor(() => app.evaluate(`document.querySelector("[data-block=money-left] p")?.textContent.trim() === "Money left this month" && /Method not recorded/.test(document.querySelector("[data-card=should-have-left]")?.innerText ?? "")`), "This month with its rows");
    await sleep(400);
    const m = await app.evaluate(TIE);
    assert.equal(m.total, m.hero, "This month: card total equals the hero amount");
    assert.match(m.text.replace(/\s+/g, " "), /Method not recorded −(?<!GH)₵105\.00/);
  });
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await openMyMoney(app, 1280, 800);
    await app.click("^Today$");
    await waitFor(() => app.evaluate(`document.querySelector("[data-block=money-left] p")?.textContent.trim() === "Money left today"`), "Today");
    await sleep(400);
    const m = await app.evaluate(TIE);
    assert.equal(m.total, m.hero, "Today: card total equals the hero amount");
    assert.doesNotMatch(m.text, /Method not recorded/);
  });
});

// rules_global.blended_profit build decision 1 (15 Dec 2026) replaced the hero and profit pairing of row 1:
// Money left spans row 1. rules_global.wide_v2 F (23 Dec 2026): under it two columns of cards: Money in, Money spent
// and Where your money should be at the left, the profit (here N 0: Estimated profit alone) and the balances at the right.
test("My money wide: Money left spans row 1; under it the money cards at the left and the profit at the right, at 1024 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[1024, 768], [1280, 800]]) {
      await openMyMoney(app, width, height);
      const m = await app.evaluate(`(() => {
        const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
        return {
          hero: box(document.querySelector("[data-block=money-left]")),
          moneyIn: box(document.querySelector("[data-card=money-in]")),
          shouldHave: box(document.querySelector("[data-card=should-have-left]")),
          profit: box(document.querySelector("[data-card=profit]"))
        };
      })()`);
      const at = `${width}px`;
      assert.ok(Math.abs(m.hero.left - m.moneyIn.left) <= 1 && Math.abs(m.hero.right - m.profit.right) <= 1, `${at}: Money left across row 1`);
      assert.ok(m.moneyIn.top >= m.hero.bottom, `${at}: the money cards under Money left`);
      assert.ok(Math.abs(m.shouldHave.left - m.moneyIn.left) <= 1 && m.shouldHave.top > m.moneyIn.bottom, `${at}: Where your money should be in the left column`);
      assert.ok(Math.abs(m.profit.top - m.moneyIn.top) <= 1 && m.profit.left > m.moneyIn.right, `${at}: Estimated profit starts the right column`);
    }
  });
});

test("My money phone: Where your money should be is a tinted bordered card like its siblings, the total on the row of its heading", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [390, 844]]) {
      await openMyMoney(app, width, height);
      const m = await app.evaluate(`(() => {
        const look = (el) => { const s = getComputedStyle(el); return { bg: s.backgroundColor, border: s.borderTopWidth, borderColor: s.borderTopColor }; };
        const card = document.querySelector("[data-card=should-have-left]");
        const [heading, total] = [card.querySelector("[data-card-title]"), card.querySelector("[data-title-figure]")];
        return { card: look(card), moneyIn: look(document.querySelector("[data-card=money-in]")), spent: look(document.querySelector("[data-card=money-spent]")),
          headingText: heading.textContent.trim(), headingTop: heading.getBoundingClientRect().top, headingBottom: heading.getBoundingClientRect().bottom, headingRight: heading.getBoundingClientRect().right, total: total.getBoundingClientRect().toJSON(), totalText: total.textContent.trim(),
          scrollWidth: document.documentElement.scrollWidth, innerWidth };
      })()`);
      const at = `${width}px`;
      // rules_global.strips (25 Dec 2026): the card is in the tint, its rows are the white strips.
      assert.notEqual(m.card.bg, "rgb(255, 255, 255)", `${at}: tinted`);
      assert.notEqual(m.card.border, "0px", `${at}: has a border`);
      assert.deepEqual(m.card, m.moneyIn, `${at}: same look as Money in`);
      assert.deepEqual(m.card, m.spent, `${at}: same look as Money spent`);
      assert.doesNotMatch(m.headingText, /·|₵/, `${at}: the heading has no total`);
      // Which of the two it is, by the lines the heading needs: tests/stripsEdge.test.js.
      const beside = Math.abs(m.total.top - m.headingTop) <= 4 && m.total.left >= m.headingRight;
      const under = Math.abs(m.total.top - m.headingBottom) <= 4 && Math.abs(m.total.right - m.headingRight) <= 1;
      assert.ok((beside || under) && /₵/.test(m.totalText), `${at}: the total is on the row of the heading at its right (strips point 8), or right under it at the right edge (point 9)`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
    }
  });
});
