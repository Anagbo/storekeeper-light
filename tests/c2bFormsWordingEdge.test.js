import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// C2b items 1, 3 and 4 in real Edge at 340, 360, 393 and 1280. Item 7 (screen 92) is in
// c2bAccessLostEdge.test.js, which needs its own entry.
const WIDTHS = [[340, 740], [360, 740], [393, 852], [1280, 800]];

const OWNER = `const shopId = await openFreshShop();
  await rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });`;

const fits = (app) => app.evaluate("document.documentElement.scrollWidth <= innerWidth");

test("C2b 1, 4: the amount box and Edit supplier (340, 360, 393, 1280)", { skip: browser ? false : "no Chrome or Edge found", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDTHS) {
      await app.open("base", width, height);
      await app.click("^Money spent$|^Spent");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-field-box] input")`), `${width}: Money spent`);
      const box = await app.evaluate(`(() => { const el = document.querySelector("[data-field-box]"); return { text: el.innerText.replace(/\\s+/g, ""), height: el.getBoundingClientRect().height, name: el.querySelector("input").getAttribute("aria-label") }; })()`);
      assert.match(box.text, /^₵?$/, `${width}: only the symbol is text in the box (${box.text})`);
      assert.equal(box.name, "Amount, Ghana cedis");
      assert.ok(box.height >= 48, `${width}: box ${box.height}px`);
      assert.ok(await fits(app), `${width}: no sideways scroll on Money spent`);

      await app.open("suppliers", width, height);
      if (width < 768) await app.steps(["^Menu", "^My money"]);
      else await app.click("^My money$");
      await app.click("See list|^You owe");
      await app.shows("^Edit Kofi Wholesale");
      const target = await app.evaluate(`document.querySelector('[aria-label="Edit Kofi Wholesale"]').getBoundingClientRect().height`);
      assert.ok(target >= 48, `${width}: the edit target is ${target}px`);
      await app.click("^Edit Kofi Wholesale$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-supplier-editor] input")`), `${width}: the editor`);
      assert.equal(await app.evaluate(`document.querySelector("[data-supplier-editor] input").value`), "Kofi Wholesale");
      assert.ok(await fits(app), `${width}: no sideways scroll on Edit supplier`);
      await app.evaluate(`(() => { const input = document.querySelector("[data-supplier-editor] input"); input.focus(); input.select(); })()`);
      await app.type("Kofi Traders");
      await app.click("^Save$");
      await app.shows("^Edit Kofi Traders");
      await sleep(100);
      assert.equal(await app.evaluate(`document.querySelectorAll("[data-supplier]").length`), 5, `${width}: the same five suppliers`);
      assert.equal(await app.evaluate(`!!document.querySelector('[data-supplier="Kofi Wholesale"]')`), false);
    }
  });
});

test("C2b 3: Add a shop has the name field only (340, 360, 393, 1280)", { skip: browser ? false : "no Chrome or Edge found", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { owner: OWNER }, env: ENV }, async (app) => {
    for (const [width, height] of WIDTHS) {
      await app.open("owner", width, height);
      if (width < 768) await app.steps(["^Menu", "^Settings"]);
      else await app.click("^Settings$");
      await app.click("^Add a shop");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-add-shop-note]")`), `${width}: Add a shop`);
      assert.equal(await app.evaluate(`document.querySelectorAll("[data-plan-fields] input").length`), 1);
      assert.doesNotMatch(await app.evaluate(`document.querySelector("main").innerText`), /Town/);
      assert.ok(await fits(app), `${width}: no sideways scroll`);
    }
  });
});
