import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { HEADER_STATE, checkHeader } from "./helpers/screenHeader.js";
import { roleWeight } from "./helpers/weights.js";

// rules_global.screen_hierarchy (20 Dec 2026) in real Edge: the shared ScreenHeader with the app's real titles at
// 340, and My money (33), the first converted screen, at 340, 800 and 1280.
// HEADER_SHOTS_DIR=<folder> saves pictures of My money at 340 and 800 (HEADER_SHOTS_NAME names the set).
const skip = !browser && "no browser";
const SHOTS = process.env.HEADER_SHOTS_DIR;
const MONEY = `await setPreference("posSetupCompleted", true);
    await setPreference("hideAmounts", false);
    await recordCreditSale({ name: "Amoto", phone: "0241234567", amountPesewas: 2700, now: Date.now() - 1000 });
    await recordCashSale({ amountPesewas: 123456, saleItems: [], now: Date.now() - 60000 });
    await recordExpense({ amountPesewas: 5000, paidAmountPesewas: 5000, category: "transport", paidWith: "cash" });
    await recordExpense({ amountPesewas: 28000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Kofi Wholesale" }, paidWith: "cash", payBy: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) });`;

async function openMoney(app, width, height) {
  await app.open("money", width, height);
  await app.tab("Money");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-card=money-in]") && document.querySelectorAll("main [data-hidden-amount]").length === 0`), `My money at ${width}`);
  await sleep(300);
}

test("pictures of My money at 340 and 800", { skip: skip || (!SHOTS && "no HEADER_SHOTS_DIR"), timeout: 600_000 }, async () => {
  mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: { money: MONEY }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 2300], [800, 2000], [1280, 1700]]) {
      await openMoney(app, width, height);
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(`${SHOTS}/my-money-${width}-${process.env.HEADER_SHOTS_NAME ?? "after"}.png`, Buffer.from(data, "base64"));
    }
  });
});

// Real titles of the app (src/pos/i18n.js), short to long. Which rule a title follows is worked out from its own
// width on one line, so the test stays right if a word changes; each of the three cases must be met by one of them.
const TITLE_KEYS = ["money.title", "details.title", "split.title", "supplier.title", "stock.arrived", "review.title", "credit.aLittleAtATime", "backup.title", "transactions.title", "items.starterBrowseTitle", "details.customers", "auth.choosePinTitle", "setup.itemsTitle", "auth.reconnectTitle", "setup.sellTitle", "home.connectNoticeTitle"];
const MOUNT = `await setPreference("posSetupCompleted", true);
    const { ScreenHeader } = await import("./src/pos/ScreenHeader.jsx");
    const { posText } = await import("./src/pos/i18n.js");
    const box = document.createElement("div");
    box.id = "header-proof";
    box.style.cssText = "position:fixed;inset:0;z-index:999;background:#fff;padding:20px 16px";
    document.body.append(box);
    const root = createRoot(box);
    window.__header = (key, { right = false, back = true } = {}) => {
      root.render(<ScreenHeader key={key + right + back} title={posText(key)} onBack={back ? () => {} : undefined} right={right ? <button type="button" aria-label="Right" className="h-12 w-12 shrink-0" /> : undefined} />);
      return true;
    };`;
const inBox = HEADER_STATE.replaceAll("document.querySelector", `document.querySelector("#header-proof").querySelector`);

test("the header at 340 with real titles: centred when it fits, else left on one line over the empty spacer, else wrapped left; a real right button keeps its space", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { mount: MOUNT }, env: ENV }, async (app) => {
    await app.open("mount", 340, 740);
    const seen = new Map();
    for (const options of [{}, { right: true }]) {
      for (const key of TITLE_KEYS) {
        await app.evaluate(`window.__header(${JSON.stringify(key)}, ${JSON.stringify(options)})`);
        await sleep(60);
        const state = await app.evaluate(inBox);
        const kind = checkHeader(state, `340 ${key}${options.right ? " with a right button" : ""}`);
        if (!options.right) seen.set(kind, [...(seen.get(kind) ?? []), key]);
      }
    }
    for (const kind of ["centred", "left", "wrapped"]) assert.ok(seen.get(kind)?.length, `a real title is ${kind} (${JSON.stringify([...seen])})`);
  });
});

const MONEY_STATE = `(() => {
  const size = (el) => { const s = getComputedStyle(el); return { text: el.textContent.trim(), size: parseFloat(s.fontSize), weight: Number(s.fontWeight) }; };
  const top = (el) => el.getBoundingClientRect().top;
  const bottom = (el) => el.getBoundingClientRect().bottom;
  return {
    overflow: document.scrollingElement.scrollWidth > innerWidth,
    sections: [...document.querySelectorAll("[data-my-money-section]")].map((section) => {
      const heading = section.querySelector("[data-section-heading]");
      const text = document.createRange();
      text.selectNodeContents(heading);
      const box = text.getBoundingClientRect();
      const before = section.previousElementSibling;
      const card = [...section.querySelectorAll("[data-block],[data-card],[data-tiles]")][0];
      return { ...size(heading), above: box.top - bottom(before), below: top(card) - box.bottom, inCard: !!heading.closest("[data-card],[data-block]") };
    }),
    methodTitles: [...document.querySelectorAll("[data-method-cards] [data-card-title]")].map((el) => ({ text: el.textContent, height: el.getBoundingClientRect().height, cut: el.scrollWidth > el.clientWidth + 0.5 })),
    titles: [...document.querySelectorAll("main [data-card-title]")].map((el) => ({ ...size(el), inCard: !!el.closest("[data-card],[data-block],[data-tiles]") })),
    cards: [...document.querySelectorAll("main [data-card]")].filter((card) => !card.querySelector("[data-card-title]")).map((card) => card.dataset.card),
    rows: [...document.querySelectorAll("main [data-card] [data-row]")].map((row) => ({ name: row.dataset.row, strip: !!row.closest("[data-strips]"), total: row.dataset.stripTotal !== undefined, label: size(row.children[0]), value: size(row.children[1]) }))
  };
})()`;

test("My money at 340, 800 and 1280: the shared header, section headings over the cards, card titles heavier than the rows", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { money: MONEY }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [800, 1000], [1024, 768], [1280, 800]]) {
      const at = `My money ${width}`;
      await openMoney(app, width, height);
      const header = await app.evaluate(HEADER_STATE);
      // sweep_30b point 22: "no Back on My money and Items (tab screens), like Sell". Wide layouts had none already.
      assert.equal(checkHeader(header, at, { back: false }), "centred", `${at}: My money is centred`);
      assert.equal(header.title, "My money");
      const state = await app.evaluate(MONEY_STATE);
      assert.equal(state.overflow, false, `${at}: no sideways scroll`);
      // From 1024px the cards are in D7's rows, which have no section headings (wiring 33).
      assert.deepEqual(state.sections.map((section) => section.text), width < 1024 ? ["Money", "Sales", "Profit", "Owed"] : [], `${at}: section headings`);
      for (const section of state.sections) {
        assert.equal(section.size, 22, `${at} ${section.text}: 22px`);
        assert.equal(section.weight, roleWeight("title"), `${at} ${section.text}: the title weight`);
        assert.ok(section.above >= 16 && section.above <= 26, `${at} ${section.text}: about 20px above (${section.above})`);
        assert.ok(section.below >= 6 && section.below <= 12, `${at} ${section.text}: about 8px below (${section.below})`);
        assert.equal(section.inCard, false, `${at} ${section.text}: outside the cards`);
      }
      assert.deepEqual(state.cards, [], `${at}: every card has a card title`);
      for (const title of state.titles) {
        assert.ok(title.size >= 17 && title.size < 22, `${at} ${title.text}: 17px or larger, under the section heading (${title.size})`);
        assert.ok(title.inCard, `${at} ${title.text}: inside its card`);
      }
      // D7's three money cards (wide_v2 F: the left column): no title is cut, and from 1280 each is on one line.
      for (const title of state.methodTitles) {
        assert.equal(title.cut, false, `${at} ${title.text}: not cut`);
        if (width >= 1280) assert.equal(title.height, state.methodTitles[0].height, `${at} ${title.text}: one line`);
      }
      const lightest =Math.min(...state.titles.map((title) => title.weight));
      assert.ok(state.rows.length >= 6, `${at}: the rows are there`);
      for (const row of state.rows) {
        // rules_global.strips (25 Dec 2026): the words and amounts of a strip are --text-strip, 15px.
        const least = row.strip ? 15 : 17;
        assert.ok(row.label.size >= least && row.value.size >= least, `${at} ${row.name}: ${least}px or larger`);
        // The summary row under the strips is bold from side to side (strips point 2).
        assert.ok(row.value.weight > row.label.weight || row.name === "debts-paid" || (row.total && row.value.weight === row.label.weight), `${at} ${row.name}: the value is heavier than the label`);
        assert.ok(lightest > row.label.weight && lightest > row.value.weight, `${at} ${row.name}: lighter than a card title`);
      }
    }
  });
});
