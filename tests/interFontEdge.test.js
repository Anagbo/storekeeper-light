import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// The app font is the bundled Inter (src/styles.css, latin and latin-ext). Real Edge: the font that
// actually draws the cedi sign ₵ (U+20B5, latin-ext file) and the curly apostrophe ’ (U+2019, latin
// file) is Inter itself, a web font, never the machine's fallback; also for a real amount on Home.

const SEEDS = { home: `await setPreference("posSetupCompleted", true); await recordCashSale({ amountPesewas: 123456 });` };

// Marks a real Home amount, and adds two probes beside it that hold only ₵ or only ’ (same styles).
const MARK = `(() => {
  const owner = [...document.querySelectorAll("main *")].find((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.includes("₵")) && el.offsetParent);
  if (!owner) return false;
  owner.setAttribute("data-font-real", "");
  for (const [name, text] of [["cedi", "₵"], ["apostrophe", "’"]]) {
    const probe = document.createElement("span");
    probe.setAttribute("data-font-probe", name);
    probe.textContent = text;
    owner.parentElement.appendChild(probe);
  }
  return document.fonts.ready.then(() => true);
})()`;

test("Inter draws ₵ and ’ (not the fallback font)", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("home", 390, 844);
    // Home is lazy-loaded ("Loading this screen…" first): poll until an amount with ₵ is drawn.
    assert.equal(await waitFor(() => app.evaluate(MARK), "a Home amount with ₵"), true, "a Home amount with ₵");
    await app.send("DOM.enable");
    await app.send("CSS.enable");
    const { root } = await app.send("DOM.getDocument", { depth: -1 });
    for (const selector of ["[data-font-probe=cedi]", "[data-font-probe=apostrophe]", "[data-font-real]"]) {
      const { nodeId } = await app.send("DOM.querySelector", { nodeId: root.nodeId, selector });
      const { fonts } = await app.send("CSS.getPlatformFontsForNode", { nodeId });
      assert.ok(fonts.length > 0, `${selector}: a font is used`);
      for (const font of fonts) {
        assert.match(font.familyName, /^Inter/, `${selector}: drawn by ${JSON.stringify(fonts)}`);
        assert.equal(font.isCustomFont, true, `${selector}: Inter is the bundled web font, not a local one`);
      }
    }
  });
});
