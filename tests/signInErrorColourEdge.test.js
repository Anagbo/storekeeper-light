import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wiring 74 COLOUR (phone test 1, 12 Dec 2026) in real Edge at 340px: after a wrong PIN for a number that
// is not the owner's, the first line is red with its icon, the two helper lines are dark body text with
// no icon, 4px apart, inside the one alert region; the PIN boxes keep their red outline; nothing overflows.
const SEED = `
  const id = await openFreshShop();
  const { rememberOwner } = await import("./src/db/rememberedOwner.js");
  const { rememberConnectedShops } = await import("./src/sync/connection.js");
  const { setApiUrl } = await import("./src/sync/auth.js");
  await becomeRole(id, "owner");
  await rememberConnectedShops([id]);
  await rememberOwner({ id, name: "Market shop", country: "GH" }, {
    userId: "u-1", role: "owner", name: "Ama Mensah", phone: "+233244123456", shopIds: [id]
  });
  await setApiUrl("http://stub.invalid");
  window.fetch = async () => Response.json({ error: "invalid_credentials" }, { status: 401 });
`;

async function typeInto(app, selector, text) {
  await waitFor(() => app.evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); if (!input) return false; input.focus(); return true; })()`), selector);
  await app.type(text);
}

const MEASURE = `(() => {
  const region = document.getElementById("sign-in-error");
  if (!region || !region.querySelector("[data-auth-helper-note]")) return null;
  const first = region.querySelector("[data-auth-error-first]");
  const helpers = [...region.querySelectorAll("[data-auth-helper-note]")];
  const box = (el) => el.getBoundingClientRect();
  const pin = document.querySelector("[data-pin-field] input");
  return {
    role: region.getAttribute("role"),
    alerts: document.querySelectorAll('[role="alert"]').length,
    first: { color: getComputedStyle(first).color, icon: !!first.querySelector("svg"), size: getComputedStyle(first).fontSize, text: first.textContent },
    helpers: helpers.map((el) => ({ color: getComputedStyle(el).color, icon: !!el.querySelector("svg"), size: getComputedStyle(el).fontSize, text: el.textContent, top: box(el).top })),
    gaps: [box(helpers[0]).top - box(first).bottom, box(helpers[1]).top - box(helpers[0]).bottom],
    textLeft: box(first.querySelector("span")).left, helperLeft: box(helpers[0]).left + parseFloat(getComputedStyle(helpers[0]).paddingLeft),
    pinInvalid: pin?.getAttribute("aria-invalid"),
    fits: document.documentElement.scrollWidth <= innerWidth && [region, ...helpers].every((el) => el.scrollWidth <= el.clientWidth + 1 && box(el).right <= innerWidth + 0.5)
  };
})()`;

test("74 at 340px in Edge: only the first wrong-PIN line is red", { skip: !browser, timeout: 180_000 }, async () => {
  await withEdgeApp({ seeds: { owner: SEED } }, async (app) => {
    await app.open("owner", 340, 640);
    await app.click("^Sign in to sync$");
    await typeInto(app, "[data-auth-column] input[type=tel]", "0201234567");
    await typeInto(app, "[data-pin-field] input", "482913");
    await app.click("^Sign in$");
    const m = await waitFor(() => app.evaluate(MEASURE), "the wrong-PIN lines");
    assert.equal(m.role, "alert");
    assert.equal(m.first.text, "Check the number and PIN, or try again in 15 minutes.");
    assert.equal(m.first.color, "rgb(185, 28, 28)", "the first line is red");
    assert.equal(m.first.icon, true);
    assert.deepEqual(m.helpers.map((line) => line.text), ["If you were removed from this shop, ask your owner.", "If your shop’s server was reset, ask your owner."]);
    for (const line of m.helpers) {
      assert.equal(line.color, "rgb(15, 23, 42)", `${line.text}: dark body text`);
      assert.equal(line.icon, false, `${line.text}: no icon`);
      assert.equal(line.size, m.first.size, `${line.text}: same size`);
    }
    for (const gap of m.gaps) assert.ok(Math.abs(gap - 4) <= 0.5, `4px between lines (${gap})`);
    assert.ok(Math.abs(m.textLeft - m.helperLeft) <= 1, "the helper lines line up with the error text");
    assert.equal(m.pinInvalid, "true", "the PIN boxes stay marked");
    assert.equal(m.fits, true, "nothing overflows at 340px");
  });
});
