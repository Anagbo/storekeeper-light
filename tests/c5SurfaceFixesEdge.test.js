import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// C5 surface drift fixes D3 and D4 in real Edge at 360 and 1280: on wide, Show {Name} the record (73)
// sits in the white task column panel (640px at most) on the grey page. The phone has no panel.

const SEEDS = {
  record: `
  const shopId = await openFreshShop();
  await recordCreditSale({ name: "Amoto", phone: "0241234567", amountPesewas: 6000, dueDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) });`
};

const MEASURE = (ready) => `(() => {
  if (!document.querySelector(${JSON.stringify(ready)})) return null;
  const area = document.querySelector("[data-page-area]");
  const panel = document.querySelector("[data-task-column]");
  const back = [...document.querySelectorAll("main button")].find((b) => b.textContent.trim() === "Back to shop");
  const box = (el) => el ? el.getBoundingClientRect().width : null;
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    page: getComputedStyle(area).backgroundColor,
    panel: panel ? { width: box(panel), background: getComputedStyle(panel).backgroundColor } : null,
    back: box(back)
  };
})()`;

const GREY = "rgb(241, 245, 249)";
const WHITE = "rgb(255, 255, 255)";

function checkPanel(m, width, at) {
  assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
  if (width < 768) {
    assert.equal(m.panel, null, `${at}: phone, no panel`);
    assert.notEqual(m.page, GREY, `${at}: phone, the page is not grey`);
    return;
  }
  assert.ok(m.panel, `${at}: a panel`);
  assert.ok(m.panel.width <= 640 + 0.5, `${at}: the panel is 640px at most (${m.panel.width})`);
  assert.equal(m.panel.background, WHITE, `${at}: a white panel`);
  assert.equal(m.page, GREY, `${at}: on the grey page`);
}

const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

test("D3, 73 Show the record at 360 and 1280", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: {} }, async (app) => {
    for (const [width, height] of [[360, 780], [1280, 800]]) {
      await app.open("record", width, height);
      await app.click("^Owed");
      if (width < 768) await app.click("^Open Amoto’s details$");
      await app.click("^Show Amoto the record$");
      const m = await waitFor(() => app.evaluate(MEASURE("[data-record-notice]")), `${width}: 73 opens`, 30_000);
      checkPanel(m, width, `73 at ${width}`);
      if (width >= 768) assert.ok(m.back >= 160 && m.back <= 240 + 0.5, `73 at ${width}: Back to shop is 160 to 240px (${m.back})`);
    }
  });
});
