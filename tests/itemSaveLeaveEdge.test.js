import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// SLOW tier. The wide Items pane (D8), real Edge at 1280: the form is clean at the same moment Saved shows, so a row
// tapped right after Saved never meets the leave question (rules_global.leave_question); a real unsaved change still asks.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SEEDS = {
  items: `await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Bread", pricePesewas: 500 });
  await createProduct({ name: "Sugar", pricePesewas: 800 });`
};

const QUESTION = `document.querySelector('[role=alertdialog][aria-labelledby="leave-draft-question"]')`;
const TITLE = `document.querySelector("#item-pane-title")?.textContent ?? ""`;
const PRICE = `document.querySelector("[data-items-detail] [data-money-field] input")`;
const row = (name) => `[...document.querySelectorAll("[data-item-row]")].find((r) => r.querySelector("[data-item-name]")?.textContent === ${JSON.stringify(name)})`;

// Taps the row in the same tick Saved is drawn: an observer runs before any later effect of that draw.
const tapOnSaved = (name) => `(() => {
  window.__tapped = null;
  const observer = new MutationObserver(() => {
    if (!document.querySelector("[data-items-saved]")?.textContent.trim()) return;
    observer.disconnect();
    ${row(name)}.click();
    window.__tapped = true;
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  return true;
})()`;

test("1280px: a row tapped as Saved shows opens with no leave question; an unsaved change still asks", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const until = (expression, what) => waitFor(() => app.evaluate(expression), what);
    const typePrice = async (text) => {
      await until(`(() => { const field = ${PRICE}; if (!field) return false; field.focus(); field.select(); return true; })()`, "the price field");
      await app.type(text);
      await until(`${PRICE}.value === ${JSON.stringify(text)}`, `the price reads ${text}`);
    };
    await app.open("items", 1280, 800);
    await app.steps(["^Items$"]);
    await until(`/Bread/.test(${TITLE})`, "Bread open");

    // Saved, several times over, both ways round.
    for (const [from, to, price] of [["Bread", "Sugar", "6"], ["Sugar", "Bread", "9"], ["Bread", "Sugar", "7"]]) {
      await typePrice(price);
      await app.evaluate(tapOnSaved(to));
      await app.click("^Save$");
      await until("window.__tapped === true", `${from}: Saved, then ${to} tapped`);
      await sleep(300);
      assert.equal(await app.evaluate(`!!${QUESTION}`), false, `${from} saved: no leave question`);
      await until(`(${TITLE}).includes(${JSON.stringify(to)})`, `${to} open`);
    }

    // A real unsaved change still asks.
    await typePrice("12");
    await app.evaluate(`(${row("Bread")}.click(), true)`);
    await until(`!!${QUESTION}`, "the leave question for an unsaved change");
    await app.click("^Stay$");
    await until(`!${QUESTION}`, "Stay closes it");
    assert.equal(await app.evaluate(`${PRICE}.value`), "12", "Stay keeps the typed price");
  });
});
