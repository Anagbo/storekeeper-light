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
  window.fetch = async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/v1/auth/register-shop") {
      return Response.json({
        accessToken: "test-access", accessExpiresAt: Date.now() + 900000,
        refreshToken: "test-refresh", refreshExpiresAt: Date.now() + 86400000,
        userId: "u-1", role: "owner", shopIds: [id], deviceId: "d", name: "Ama Mensah"
      }, { status: 201 });
    }
    if (path === "/v1/sync/push") {
      window.__restoreStarted = JSON.parse(init.body).restore === true;
      return new Promise(() => {});
    }
    return Response.json({ error: "invalid_credentials" }, { status: 401 });
  };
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
  await checkSignInWidth(app, "#sign-in-reason", width);
  await typeInto(app, "[data-auth-column] input[type=tel]", OWNER_PHONE);
  await typeInto(app, "[data-pin-field] input", PIN);
  await app.click("^Sign in$");
  await checkSignInWidth(app, "#sign-in-error", width);
}

async function checkSignInWidth(app, message, viewportWidth) {
  const widthDifference = await waitFor(() => app.evaluate(`(() => {
    const form = document.querySelector("[data-auth-column] form");
    if (!form?.querySelector(${JSON.stringify(message)})) return null;
    const submit = form.querySelector('button[type="submit"]');
    return { pixels: form.getBoundingClientRect().width - submit.getBoundingClientRect().width };
  })()`), `Sign in form with ${message}`);
  assert.ok(Math.abs(widthDifference.pixels) <= 1, `Sign in fills the form at ${viewportWidth}px with ${message}`);
}

const edge = { skip: !browser, timeout: 180_000 };

async function submitReconnect(app) {
  await app.click("^Connect my shop again$");
  await typeInto(app, "[data-pin-field] input", PIN);
  await typeInto(app, "[data-pin-field] + [data-pin-field] input", PIN);
  await app.click("^Connect my shop again$");
}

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

test("93 fits phone, rail and wide, returns to Sign in, and opens Home while the restore is in flight", edge, async () => {
  await withEdgeApp({ seeds: { owner: OWNER_SEED } }, async (app) => {
    for (const [width, height] of [[340, 640], [768, 1024], [1024, 768], [1280, 800]]) {
      await wrongSignIn(app, width, height);
      await app.click("^Connect my shop again$");
      const layout = await waitFor(() => app.evaluate(`(() => {
        const column = document.querySelector("[data-auth-column]");
        if (!column?.textContent.includes("Choose a PIN and type it again.")) return null;
        const controls = [...column.querySelectorAll("button,input")];
        const main = column.querySelector('[data-look="main"]');
        return {
          ready: !main.disabled,
          namePrefilled: column.querySelector('input[autocapitalize="words"]').value === "Ama Mensah",
          readOnlyTiles: column.querySelectorAll("dd").length,
          buttonWidth: main.getBoundingClientRect().width,
          targets: controls.every((node) => node.getBoundingClientRect().height >= 48),
          fits: column.scrollWidth <= column.clientWidth && document.documentElement.scrollWidth <= innerWidth &&
            controls.every((node) => {
              const { left, right } = node.getBoundingClientRect();
              return left >= 0 && right <= innerWidth;
            })
        };
      })()`), "screen 93’s read-only tiles, PIN fields and disabled reason");
      assert.equal(layout.targets, true, `${width}px targets`);
      assert.equal(layout.fits, true, `${width}px viewport`);
      assert.equal(layout.ready, false);
      assert.equal(layout.namePrefilled, true);
      assert.equal(layout.readOnlyTiles, 2);
      if (width >= 768) assert.ok(layout.buttonWidth >= 160 && layout.buttonWidth <= 240);
    }
    await app.click("^Back$");
    await waitFor(() => app.evaluate(`document.querySelector("h1")?.textContent === "Sign in"`), "Back returns to Sign in");
    await typeInto(app, "[data-pin-field] input", PIN);
    await app.click("^Sign in$");
    await submitReconnect(app);
    await waitFor(() => app.evaluate(`Boolean(document.querySelector("[data-home-sell]")) && window.__restoreStarted`), "Home and the restore push");
    assert.equal(await app.evaluate(`document.body.textContent.includes("Signed in as")`), false);
  });
});

test("the resend strip fits above the page and leaves Sell tappable at 340, 768 and 1280px", edge, async () => {
  await withEdgeApp({ seeds: { owner: OWNER_SEED } }, async (app) => {
    for (const [width, height] of [[340, 640], [768, 1024], [1280, 800]]) {
      await wrongSignIn(app, width, height);
      await submitReconnect(app);
      await waitFor(() => app.evaluate(`(() => {
        const line = document.querySelector('[data-resend-progress="running"]');
        return line?.textContent.includes("Sending your records, 0 of ") &&
          document.querySelector("[data-syncing]")?.textContent === "Syncing…";
      })()`), "running resend and its neutral chip");
      await app.evaluate(`Object.defineProperty(navigator, "onLine", { value: false, configurable: true }); window.dispatchEvent(new Event("offline"))`);
      const layout = await waitFor(() => app.evaluate(`(() => {
        const line = document.querySelector('[data-resend-progress="paused"]');
        const chip = document.querySelector('[data-sync-chip="waiting"]');
        if (!line?.textContent.includes("It continues when you are online.") || !chip) return null;
        const page = document.querySelector("[data-page-area]");
        const sell = document.querySelector("[data-home-sell]");
        if (!sell) return null;
        const strip = line.getBoundingClientRect();
        const button = sell.getBoundingClientRect();
        const text = line.querySelector("p");
        const x = button.left + button.width / 2;
        const y = button.top + button.height / 2;
        return {
          x, y,
          chip: chip.getAttribute("aria-label"),
          underHeader: strip.top >= (document.querySelector("header")?.getBoundingClientRect().bottom ?? 0),
          fullWidth: Math.abs(strip.width - page.clientWidth) <= 1,
          fits: document.documentElement.scrollWidth <= innerWidth && text.scrollWidth <= text.clientWidth,
          lines: Math.round(text.clientHeight / parseFloat(getComputedStyle(text).lineHeight)),
          clear: strip.bottom <= button.top && document.elementFromPoint(x, y)?.closest("[data-home-sell]") === sell
        };
      })()`), "paused strip, waiting chip and Sell content");
      assert.match(layout.chip, /^Waiting to sync \(\d+\)$/);
      assert.ok(layout.underHeader && layout.fullWidth && layout.fits && layout.clear, `${width}px: ${JSON.stringify(layout)}`);
      assert.ok(layout.lines <= 2, `${width}px strip wraps to ${layout.lines} lines`);
      for (const type of ["mousePressed", "mouseReleased"]) {
        await app.send("Input.dispatchMouseEvent", { type, x: layout.x, y: layout.y, button: "left", clickCount: 1 });
      }
      await waitFor(() => app.evaluate(`!document.querySelector("[data-home-sell]") && Boolean(document.querySelector('[data-resend-progress="paused"]'))`), "Sell opens and still shows the strip");
    }
  });
});
