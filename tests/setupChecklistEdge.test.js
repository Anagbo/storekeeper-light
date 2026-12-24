import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor } from "./helpers/edgeApp.js";
import { cardsDrawn, drawn, onHome, toHome, until, WIDTHS, withSetupShops } from "./helpers/setupCardEdge.js";

// rules_global.setup_checklist in real Edge at 340 and 1280px: the owner's setup card at the top of Home, its rows, the
// screens they open and Back, what ticks and changes them, and “Skip for now”, also after a reload. Every state ever drawn
// is recorded, not only the last. The shops that never have the card: setupChecklistNeverEdge.test.js.
// SETUP_SHOTS_DIR=<folder> saves the pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.SETUP_SHOTS_DIR;

const CARD = `(() => {
  const card = document.querySelector("[data-setup-card]");
  if (!card) return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, left: r.left, right: r.right, height: r.height }; };
  const main = document.querySelector("main");
  // Helper lines are 13px (wide_v2, 23 Dec 2026): only the shared text-helper class may be under 17px.
  const texts = [...card.querySelectorAll("*")].filter((el) => !el.closest(".text-helper") && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()));
  return {
    title: card.querySelector("h2").textContent, ...box(card),
    rows: [...card.querySelectorAll("[data-setup-row]")].map((row) => ({ ...box(row), button: row.tagName === "BUTTON" })),
    skip: { ...box(card.querySelector("[data-setup-skip]")), text: card.querySelector("[data-setup-skip]").textContent },
    smallest: Math.min(...texts.map((el) => parseFloat(getComputedStyle(el).fontSize))),
    above: [...main.querySelectorAll("[data-block], [data-home-row-1]")].every((el) => card.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING),
    actionsFirst: main.querySelector("[data-home-actions]").getBoundingClientRect().bottom <= card.getBoundingClientRect().top,
    gridLeft: box(main.querySelector("[data-home-row-1]") ?? main.querySelector("[data-block]")).left,
    gridRight: box(main.querySelector("[data-home-row-1]") ?? main.querySelector("[data-block]")).right,
    wider: [...card.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > innerWidth + 0.5 || (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline")).length,
    innerWidth, sideways: document.documentElement.scrollWidth > innerWidth
  };
})()`;

const title = (app, text) => waitFor(() => app.evaluate(`[...document.querySelectorAll("main h1")].some((h) => h.textContent.trim() === ${JSON.stringify(text)})`), `the screen ${text}`);

async function shot(app, name, width) {
  if (!SHOTS) return;
  await app.evaluate("(document.activeElement?.blur(), true)");
  await sleep(200);
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}-${width}.png`, Buffer.from(data, "base64"));
}

// lines counts the words only: the tick sits in the chip's corner, not on their line (sweep_30b point 3, 23 Dec 2026).
const CHOICE = `(() => {
  const row = document.querySelector("[data-sell-choice]");
  if (!row) return null;
  row.scrollIntoView({ block: "center" });
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, height: r.height }; };
  const chips = [...row.querySelectorAll("[data-sell-choice-value]")];
  const texts = [...row.querySelectorAll("*")].filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()));
  return {
    label: row.querySelector("#settings-sell-choice-label").textContent, ...box(row),
    chips: chips.map((chip) => ({ ...box(chip), text: chip.textContent.trim(), chosen: chip.getAttribute("aria-pressed") === "true", tick: !!chip.querySelector("[data-chip-tick]"), clipped: chip.scrollWidth > chip.clientWidth + 1, lines: Math.round((() => { const range = document.createRange(); range.selectNodeContents(chip); if (chip.querySelector("[data-chip-tick]")) range.setStartAfter(chip.querySelector("[data-chip-tick]")); return range.getBoundingClientRect().height; })() / parseFloat(getComputedStyle(chip).lineHeight)) })),
    group: row.closest("section, div.border-t-2")?.querySelector("h2, h3")?.textContent,
    smallest: Math.min(...texts.map((el) => parseFloat(getComputedStyle(el).fontSize))),
    innerWidth, sideways: document.documentElement.scrollWidth > innerWidth
  };
})()`;

// Opens Settings from Home, looks at the row (first drawn with the saved choice, never the other), taps the other choice
// and goes back to Home.
async function chooseInSettings(app, width, saved, next) {
  const at = `${width}px, 47 with ${saved} saved`;
  await app.evaluate("(window.__choices.splice(0), true)");
  if (width >= 1024) await app.click("^Settings$");
  else await app.menuRow("Settings");
  const row = await waitFor(() => app.evaluate(CHOICE), `${at}: the row`);
  await sleep(300);
  assert.deepEqual(await app.evaluate("window.__choices"), [saved], `${at}: never drawn with the other choice`);
  assert.equal(row.label, "How do you want to sell?");
  assert.equal(row.group, "Preferences", at);
  assert.deepEqual(row.chips.map(({ text, chosen, tick }) => [text, chosen, tick]), ["Just numbers", "With items"].map((text) => [text, text === saved, text === saved]), at);
  assert.ok(row.chips.every((chip) => chip.height >= 48 && !chip.clipped && chip.lines === 1), `${at}: 48px, on one line, not clipped: ${JSON.stringify(row.chips)}`);
  assert.ok(row.smallest >= 17 && !row.sideways && row.left >= 0 && row.right <= row.innerWidth, `${at}: 17px or more, inside the screen`);
  await shot(app, `settings-sell-choice-${saved === "With items" ? "items" : "numbers"}`, width);
  await app.click(`^${next}$`);
  await waitFor(async () => (await app.evaluate(CHOICE)).chips.find((chip) => chip.chosen)?.text === next, `${at}: ${next} is chosen`);
  await app.toHome();
  await onHome(app);
}

// Back in the header of the screen that shows, or null.
const BACK = `(() => {
  const back = [...document.querySelectorAll("main [data-header-bar] button[aria-label=Back]")].find((button) => button.offsetParent);
  if (!back) return null;
  const r = back.getBoundingClientRect();
  return { width: r.width, height: r.height, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth };
})()`;
async function pressBack(app, at) {
  assert.deepEqual(await app.evaluate(BACK), { width: 48, height: 48, inside: true }, `${at}: Back shows`);
  await app.click("^Back$");
}
// The phone's Items is a tab with no Back, also from the card (sweep_30b point 22, 24 Dec 2026): the Home tab goes back.
async function leaveItems(app, width, at) {
  if (width >= 768) return pressBack(app, at);
  assert.equal(await app.evaluate(BACK), null, `${at}: no Back on the phone's Items`);
  return app.toHome();
}

// 39 is titled “Items” on phone and wide (wide_v2 E, 23 Dec 2026).
const ITEMS_TITLE = "Items";
const openRows = () => [["^Add items$", ITEMS_TITLE], ["^Receive MoMo payments$", "Receive MoMo payments"], ["^Connect my shop$", "Connect my shop"]];

for (const [width, height] of WIDTHS) {
  test(`${width}px: 21 items without a price: no price row and not counted; at 20 it is there, at 21 gone again`, { skip, timeout: 240_000 }, async () => {
    await withSetupShops(async (app) => {
      const at = `${width}px`;
      const NO_PRICE_ROW = "1 of 3 done | Add items (Done) | Receive MoMo payments | Connect my shop";
      await app.open("manyUnpriced", width, height);
      await toHome(app);
      await until(app, NO_PRICE_ROW, `${at}: 21 items without a price`);
      await sleep(400);
      assert.deepEqual([...new Set(await cardsDrawn(app))], [NO_PRICE_ROW], `${at}: the price row is never drawn`);
      await app.evaluate(`__do.price("Item 1", 500)`);
      await until(app, "1 of 4 done | Add items (Done) | Set a price for 20 items | Receive MoMo payments | Connect my shop", `${at}: 20 items without a price`);
      await app.evaluate(`__do.item("Item 22", null)`);
      await until(app, NO_PRICE_ROW, `${at}: 21 again`);
    });
  });

  test(`${width}px: the card, its rows and Back, what ticks and changes them, the selling choice, Skip for now and a reload`, { skip, timeout: 240_000 }, async () => {
    await withSetupShops(async (app) => {
      const at = `${width}px`;
      await app.open("newItems", width, height);
      await toHome(app);
      const NEW_SHOP = "0 of 3 done | Add items | Receive MoMo payments | Connect my shop";
      await until(app, NEW_SHOP, `${at}: a new shop With items`);
      await sleep(400);
      assert.deepEqual(await cardsDrawn(app), [NEW_SHOP], `${at}: never another card`);

      const card = await app.evaluate(CARD);
      assert.equal(card.title, "Set up your shop");
      assert.equal(card.skip.text, "Skip for now");
      assert.ok(card.above, `${at}: before the figures`);
      // wide_v2 HOME ROW (owner 23 Dec 2026): on wide Sell and Money spent are above the card; on the phone it is first.
      assert.equal(card.actionsFirst, width >= 768, `${at}: Sell and Money spent above the card on wide only`);
      assert.ok(Math.abs(card.left - card.gridLeft) < 1 && Math.abs(card.right - card.gridRight) < 1, `${at}: full width, as the grid under it`);
      assert.ok(card.rows.every((row) => row.button && row.height >= 48) && card.skip.height >= 48, `${at}: 48px targets`);
      assert.ok(card.rows.every((row) => row.right - row.left > (card.right - card.left) * 0.85), `${at}: the whole row is the target`);
      assert.ok(card.smallest >= 17, `${at}: 17px or more`);
      assert.deepEqual([card.wider, card.sideways], [0, false], `${at}: nothing overflows`);
      await shot(app, "card-new-shop", width);

      for (const [row, opens] of openRows()) {
        // The screen's own Back, then the device's.
        for (const back of [() => (opens === ITEMS_TITLE ? leaveItems(app, width, `${at}: ${opens}`) : pressBack(app, `${at}: ${opens}`)), () => app.evaluate("history.back()")]) {
          await app.click(row);
          await title(app, opens);
          if (opens === ITEMS_TITLE) await shot(app, "items-from-setup", width);
          await back();
          await onHome(app);
          await until(app, NEW_SHOP, `${at}: back from ${opens}`);
        }
      }
      assert.deepEqual([...new Set(await cardsDrawn(app))], [NEW_SHOP], `${at}: only this card, on every return`);

      await app.evaluate(`__do.item("Rice", 1500)`);
      const PRICED = "1 of 3 done | Add items (Done) | Receive MoMo payments | Connect my shop";
      await until(app, PRICED, `${at}: an item with a price`);
      const ticked = await app.evaluate(CARD);
      assert.deepEqual(ticked.rows.map((row) => row.button), [false, true, true], `${at}: a done row opens nothing`);
      assert.ok(ticked.rows.every((row) => row.height >= 48));
      await app.evaluate(`__do.item("Milo", null)`);
      await until(app, "1 of 4 done | Add items (Done) | Set a price for 1 item | Receive MoMo payments | Connect my shop", `${at}: one item with no price`);
      await app.evaluate(`__do.item("Sugar", null)`);
      const TWO_PRICES = "1 of 4 done | Add items (Done) | Set a price for 2 items | Receive MoMo payments | Connect my shop";
      await until(app, TWO_PRICES, `${at}: two items with no price`);
      const full = await app.evaluate(CARD);
      assert.deepEqual([full.wider, full.sideways], [0, false], `${at}: nothing overflows`);
      await shot(app, "card-partly-done", width);
      await app.click("^Set a price for 2 items$");
      await title(app, ITEMS_TITLE);
      await leaveItems(app, width, `${at}: the prices`);
      await until(app, TWO_PRICES, `${at}: back from the prices`);
      if (width >= 1024) {
        // From the sidebar the same page has no Back, as before.
        await app.tab("Items");
        await title(app, ITEMS_TITLE);
        assert.equal(await app.evaluate(BACK), null, `${at}: Items from the sidebar`);
        await app.toHome();
        await onHome(app);
      }
      await app.evaluate(`Promise.all([__do.price("Milo", 500), __do.price("Sugar", 700)]).then(() => true)`);
      await until(app, PRICED, `${at}: every item has a price`);

      // The choice of 21 is changed on 47, by tapping; the card's rows follow at once.
      await chooseInSettings(app, width, "With items", "Just numbers");
      await until(app, "0 of 2 done | Receive MoMo payments | Connect my shop", `${at}: Just numbers has no item rows`);
      await chooseInSettings(app, width, "Just numbers", "With items");
      await until(app, PRICED, `${at}: With items again`);

      await drawn(app);
      await app.click("^Skip for now$");
      await until(app, "Home", `${at}: the card is gone`);
      await app.reload();
      await toHome(app);
      await sleep(700);
      assert.deepEqual([...new Set(await drawn(app))], ["Home"], `${at}: still gone after a reload, never drawn`);

      // The salesperson row is there in a connected shop only, and not counted.
      await app.open("connected", width, height);
      await toHome(app);
      const CONNECTED = "1 of 3 done | Add items | Receive MoMo payments | Connect my shop (Done) | Add a salesperson";
      await until(app, CONNECTED, `${at}: a connected shop`);
      await app.click("^Add a salesperson$");
      await title(app, "Add a salesperson");
      await pressBack(app, `${at}: Add a salesperson`);
      await onHome(app);
      await until(app, CONNECTED, `${at}: back from Add a salesperson`);
      assert.deepEqual([...new Set(await cardsDrawn(app))], [CONNECTED], `${at}: never another card`);
      await shot(app, "card-connected", width);
    });
  });
}
