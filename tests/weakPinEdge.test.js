import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.weak_pin in real Edge at 340px on 75 Connect my shop: the server answers 400 pin_too_weak;
// “Choose a PIN that is harder to guess.” shows under the PIN boxes in the alert region, red, and
// nothing overflows.
const SEED = `
  await openFreshShop();
  const { saveShopName } = await import("./src/db/shops.js");
  const { setApiUrl } = await import("./src/sync/auth.js");
  await saveShopName("Market shop");
  await setApiUrl("http://stub.invalid");
  window.fetch = async () => Response.json({ error: "pin_too_weak" }, { status: 400 });
`;

async function typeInto(app, selector, text) {
  await waitFor(() => app.evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); if (!input) return false; input.focus(); return true; })()`), selector);
  await app.type(text);
}

const MEASURE = `(() => {
  const line = document.getElementById("connect-error");
  if (!line) return null;
  const pins = [...document.querySelectorAll("[data-pin-field]")];
  const box = (el) => el.getBoundingClientRect();
  return {
    text: line.textContent, role: line.getAttribute("role"), color: getComputedStyle(line).color,
    belowPins: box(line).top >= box(pins.at(-1)).bottom - 0.5,
    fits: document.documentElement.scrollWidth <= innerWidth && line.scrollWidth <= line.clientWidth + 1 && box(line).right <= innerWidth + 0.5
  };
})()`;

test("75 at 340px in Edge: the weak PIN line under the PIN boxes, nothing overflows", { skip: !browser, timeout: 180_000 }, async () => {
  await withEdgeApp({ seeds: { fresh: SEED } }, async (app) => {
    await app.open("fresh", 340, 640);
    await app.openMenu("^Open menu$|^Menu$");
    await app.click("^Settings$");
    await app.click("^Connect my shop$");
    await typeInto(app, "[data-auth-column] input[autocapitalize=words]", "Ama");
    await typeInto(app, "[data-auth-column] input[type=tel]", "0244123456");
    await typeInto(app, "[data-pin-field] input", "123456");
    await typeInto(app, "[data-pin-field] + [data-pin-field] input", "123456");
    await app.click("^Connect my shop$");
    const m = await waitFor(() => app.evaluate(MEASURE), "the weak PIN line");
    assert.equal(m.text, "Choose a PIN that is harder to guess.");
    assert.equal(m.role, "alert");
    assert.equal(m.color, "rgb(185, 28, 28)");
    assert.equal(m.belowPins, true, "under the PIN boxes");
    assert.equal(m.fits, true, "nothing overflows at 340px");
  });
});
