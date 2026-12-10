import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

const OWNER_PHONE = "0244123456";
const PIN = "482913";
const OWNER_SEED = `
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
  window.fetch = async () => new Response(JSON.stringify({ error: "invalid_credentials" }), { status: 401 });
`;

async function typeInto(app, selector, text) {
  await waitFor(() => app.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    if (!input) return false;
    input.focus();
    return true;
  })()`), selector);
  await app.type(text);
}

async function wrongSignIn(app, width, height) {
  await app.open("owner", width, height);
  await app.click("^Sign in to sync$");
  await typeInto(app, "[data-auth-column] input[type=tel]", OWNER_PHONE);
  await typeInto(app, "[data-pin-field] input", PIN);
  await app.click("^Sign in$");
}

const edge = { skip: !browser, timeout: 180_000 };

test("74 keeps Sign in visible at 340px on the first wrong answer", edge, async () => {
  await withEdgeApp({ seeds: { owner: OWNER_SEED } }, async (app) => {
    await wrongSignIn(app, 340, 640);
    const layout = await waitFor(() => app.evaluate(`(() => {
      const column = document.querySelector("[data-auth-column]");
      if (!column?.textContent.includes("Was your shop’s server reset?")) return null;
      const main = column.querySelector('[data-look="main"]');
      const reconnect = column.querySelector('[data-look="other"]');
      return {
        mainBottom: main.getBoundingClientRect().bottom, innerHeight,
        solidButtons: column.querySelectorAll('[data-look="main"]').length,
        reconnectHeight: reconnect.getBoundingClientRect().height,
        fits: column.scrollWidth <= column.clientWidth && document.documentElement.scrollWidth <= innerWidth
      };
    })()`), "the owner’s wrong-PIN message and reconnect offer");
    assert.ok(layout.mainBottom <= layout.innerHeight, `Sign in ends at ${layout.mainBottom}px in a ${layout.innerHeight}px viewport`);
    assert.equal(layout.solidButtons, 1);
    assert.ok(layout.reconnectHeight >= 48);
    assert.equal(layout.fits, true);
  });
});
