import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

const OWNER_PHONE = "0244123456";
const OTHER_PHONE = "0201234567";
const PIN = "482913";
const VIEWPORTS = [[340, 640], [393, 852], [768, 1024], [1024, 768], [1280, 800]];
const OFFLINE_HELPER = "No internet? Selling still works. Sign in when you are online.";
const OFFER_TITLE = "Was your shop’s server reset?";
const OFFER_BODY = "Your records are safe on this phone. You can connect the shop again.";
// Nothing sticks out of the form: on wide the frame is the white panel (its action bar reaches the panel's edges).
// The row pinned to the bottom of the phone (Sign in) runs over the column's sides to those of the page: there the page is measured.
const FRAME_FITS = `((frame) => frame.scrollWidth <= frame.clientWidth)(column.closest("[data-task-column]") ?? (column.querySelector("[data-pos-bottom-row]") ? column.parentElement : column))`;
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
const FRESH_SEED = `
  await openFreshShop();
  const { saveShopName } = await import("./src/db/shops.js");
  await saveShopName("Market shop");
`;
const TEMP_PIN_SEED = `
  ${OWNER_SEED}
  const ownerFetch = window.fetch;
  window.fetch = (url, init) => new URL(url).pathname === "/v1/auth/login"
    ? Promise.resolve(Response.json({ error: "pin_change_required" }, { status: 403 }))
    : ownerFetch(url, init);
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

async function openSignIn(app, width, height) {
  await app.open("owner", width, height);
  await app.click("^Sign in to sync$");
  await checkSignInWidth(app, "#sign-in-reason", width);
}

async function submitSignIn(app, phone) {
  await typeInto(app, "[data-auth-column] input[type=tel]", phone);
  await typeInto(app, "[data-pin-field] input", PIN);
  await app.click("^Sign in$");
}

async function wrongSignIn(app, width, height) {
  await openSignIn(app, width, height);
  await submitSignIn(app, OWNER_PHONE);
  await checkSignInWidth(app, "#sign-in-error", width);
}

async function checkSignInWidth(app, message, viewportWidth) {
  const widthDifference = await waitFor(() => app.evaluate(`(() => {
    const form = document.querySelector("[data-auth-column] form");
    if (!form?.querySelector(${JSON.stringify(message)})) return null;
    const submit = form.querySelector('button[type="submit"]');
    const formBox = form.getBoundingClientRect();
    const box = submit.getBoundingClientRect();
    return { pixels: formBox.width - box.width, width: box.width, right: formBox.right - box.right };
  })()`), `Sign in form with ${message}`);
  // Wide (wide_v2 C, D): 240px at the right of the panel's action bar.
  if (viewportWidth >= 768) {
    assert.ok(Math.abs(widthDifference.width - 240) <= 1, `Sign in is 240px at ${viewportWidth}px with ${message} (${widthDifference.width})`);
    assert.ok(Math.abs(widthDifference.right) <= 1, `Sign in is at the right at ${viewportWidth}px with ${message}`);
    return;
  }
  assert.ok(Math.abs(widthDifference.pixels) <= 1, `Sign in fills the form at ${viewportWidth}px with ${message}`);
}

const edge = { skip: !browser, timeout: 180_000 };

async function checkFormLayout(app, { screen, title, action, content, width }) {
  const layout = await waitFor(() => app.evaluate(`(() => {
    const column = document.querySelector("[data-auth-column]");
    if (column?.querySelector("h1")?.textContent !== ${JSON.stringify(title)} ||
        !column.textContent.includes(${JSON.stringify(content)})) return null;
    const button = column.querySelector('form button[type="submit"][data-look="main"]');
    if (button?.textContent.trim() !== ${JSON.stringify(action)}) return null;
    const controls = [...column.querySelectorAll("input, button")].filter((el) => el.getClientRects().length);
    const box = column.getBoundingClientRect();
    const style = getComputedStyle(column);
    const innerLeft = box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
    const innerRight = box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
    const actionBox = button.getBoundingClientRect();
    return {
      buttonHeight: actionBox.height,
      widthDifference: actionBox.width - (innerRight - innerLeft),
      leftDifference: actionBox.left - innerLeft,
      buttonWidth: actionBox.width,
      rightDifference: actionBox.right - innerRight,
      fits: ${FRAME_FITS} && document.documentElement.scrollWidth <= innerWidth &&
        controls.every((el) => {
          const { left, right } = el.getBoundingClientRect();
          return left >= -0.5 && right <= innerWidth + 0.5;
        })
    };
  })()`), `${screen} form and ${content}`);
  const at = `${screen} at ${width}px`;
  if (width >= 768) {
    // wide_v2 C, D: 240px, wider only for its words, at the right.
    assert.ok(layout.buttonWidth >= 239.5 && layout.buttonWidth <= 300, `${at}: button is ${layout.buttonWidth}px`);
    assert.ok(Math.abs(layout.rightDifference) <= 1, `${at}: button ends ${layout.rightDifference}px from the column`);
  } else {
    assert.ok(Math.abs(layout.widthDifference) <= 1, `${at}: button width differs by ${layout.widthDifference}px`);
    assert.ok(Math.abs(layout.leftDifference) <= 1, `${at}: button starts ${layout.leftDifference}px from the column`);
  }
  assert.ok(layout.buttonHeight >= 48, `${at}: 48px button target`);
  assert.equal(layout.fits, true, `${at}: no sideways overflow`);
}

async function submitReconnect(app) {
  await app.click("^Connect my shop again$");
  await typeInto(app, "[data-pin-field] input", PIN);
  await typeInto(app, "[data-pin-field] + [data-pin-field] input", PIN);
  await app.click("^Connect my shop again$");
}

async function measureSignInFooter(app, expectedText = OFFLINE_HELPER) {
  return waitFor(() => app.evaluate(`(() => {
    const column = document.querySelector("[data-auth-column]");
    const helper = column?.querySelector("[data-auth-helper]");
    if (helper?.textContent !== ${JSON.stringify(OFFLINE_HELPER)} ||
        !column.textContent.includes(${JSON.stringify(expectedText)})) return null;
    const box = (el) => el.getBoundingClientRect().toJSON();
    const signIn = column.querySelector('[data-look="main"]');
    const forgot = [...column.querySelectorAll("button")].find((button) => button.textContent === "Forgot your PIN?");
    const offer = column.querySelector('[aria-labelledby="reconnect-offer-title"]');
    const title = offer?.querySelector("h2");
    const reconnect = offer?.querySelector("button");
    const dividerStyle = offer && getComputedStyle(offer);
    const buttonStyle = reconnect && getComputedStyle(reconnect);
    return {
      signIn: box(signIn), forgot: box(forgot), helper: box(helper), innerHeight,
      solidButtons: column.querySelectorAll('[data-look="main"]').length,
      fits: ${FRAME_FITS} && document.documentElement.scrollWidth <= innerWidth &&
        (!offer || offer.scrollWidth <= offer.clientWidth),
      offer: offer && {
        title: title.textContent,
        top: box(offer).top,
        titleTop: box(title).top,
        dividerWidth: parseFloat(dividerStyle.borderTopWidth),
        dividerColor: dividerStyle.borderTopColor,
        reconnect: box(reconnect),
        // 16b a: the secondary look is white with a 1px #94A3B8 line (was the tint #EEF5F0); never a 2px outline.
        tinted: buttonStyle.backgroundColor === "rgb(255, 255, 255)" && parseFloat(buttonStyle.borderTopWidth) === 1 && buttonStyle.borderTopColor === "rgb(148, 163, 184)",
        centered: buttonStyle.justifyContent === "center" && buttonStyle.textAlign === "center"
      }
    };
  })()`), expectedText);
}

test("74 puts the reconnect offer below the helper; both buttons fill the form on the phone and are 240px at the right on wide", edge, async () => {
  await withEdgeApp({ seeds: { owner: OWNER_SEED } }, async (app) => {
    for (const [width, height] of VIEWPORTS) {
      await wrongSignIn(app, width, height);
      await checkFormLayout(app, { screen: 74, title: "Sign in", action: "Sign in", content: OFFER_BODY, width });
      const { signIn, forgot, helper, offer, solidButtons, fits, innerHeight } = await measureSignInFooter(app, OFFER_BODY);
      assert.equal(offer?.title, OFFER_TITLE, `${width}px: reconnect heading`);
      // Sign in ends the page and stays in view: in the panel's action bar on wide, in the row pinned to the bottom of the phone.
      assert.ok(forgot.bottom <= helper.top, `${width}px: Forgot, then the helper`);
      assert.ok(width >= 768 ? signIn.top >= offer.reconnect.bottom || signIn.bottom <= innerHeight : signIn.top >= 0 && signIn.bottom <= innerHeight, `${width}px: Sign in is in view`);
      assert.ok(Math.abs(offer.top - helper.bottom - 12) <= 0.5, `${width}px: 12px above the divider`);
      assert.equal(offer.dividerWidth, 1, `${width}px: 1px divider`);
      assert.equal(offer.dividerColor, "rgb(226, 232, 240)", `${width}px: divider color`);
      assert.ok(Math.abs(offer.titleTop - offer.top - offer.dividerWidth - 10) <= 0.5, `${width}px: 10px below the divider`);
      assert.ok(Math.abs(offer.reconnect.width - signIn.width) <= 1, `${width}px: matching button widths`);
      assert.ok(Math.abs(offer.reconnect.left - signIn.left) <= 1, `${width}px: matching left edges`);
      assert.equal(offer.reconnect.height, 48, `${width}px: 48px reconnect button`);
      assert.ok(offer.tinted && offer.centered, `${width}px: secondary tint button (no 2px outline) with a centered label`);
      assert.equal(solidButtons, 1);
      assert.equal(fits, true, `${width}px: no sideways overflow`);
      if (width === 340) {
        assert.ok(signIn.top >= 0 && signIn.bottom <= innerHeight, `Sign in fits in the first ${innerHeight}px screen`);
      }
    }
  });
});

test("74 keeps the helper directly below Forgot your PIN? after a wrong answer for a non-owner number", edge, async () => {
  await withEdgeApp({ seeds: { owner: OWNER_SEED } }, async (app) => {
    await openSignIn(app, 340, 640);
    const before = await measureSignInFooter(app);
    await submitSignIn(app, OTHER_PHONE);
    const after = await measureSignInFooter(app, "If your shop’s server was reset, ask your owner.");
    assert.equal(after.offer, null);
    assert.ok(after.forgot.bottom <= after.helper.top);
    assert.ok(after.signIn.top >= 0 && after.signIn.bottom <= after.innerHeight, "Sign in stays in view");
    assert.equal(after.helper.top - after.forgot.bottom, before.helper.top - before.forgot.bottom);
  });
});

test("75, 77 and 78 main buttons fill the form at 340 and 393px and are 240px at the right at 768, 1024 and 1280px", edge, async () => {
  await withEdgeApp({ seeds: { fresh: FRESH_SEED, temporaryPin: TEMP_PIN_SEED } }, async (app) => {
    for (const [width, height] of VIEWPORTS) {
      await app.open("fresh", width, height);
      if (width < 768) await app.openMenu("^Open menu$|^Menu$");
      await app.click("^Settings$");
      await app.click("^Connect my shop$");
      await checkFormLayout(app, { screen: 75, title: "Connect my shop", action: "Connect my shop", content: "Your shop is only on this phone.", width });

      await app.open("temporaryPin", width, height);
      await app.click("^Sign in to sync$");
      await app.click("^Forgot your PIN");
      await checkFormLayout(app, { screen: 77, title: "Forgot your PIN", action: "Set new PIN", content: "Recovery code", width });
      await app.click("^Back$");
      await checkSignInWidth(app, "#sign-in-reason", width);
      await submitSignIn(app, OWNER_PHONE);
      await checkFormLayout(app, { screen: 78, title: "Choose your own PIN", action: "Save my PIN", content: "New PIN", width });
      await app.click("^Back$");
      await checkSignInWidth(app, "#sign-in-reason", width);
    }
  });
});

test("93 fits phone, rail and wide, returns to Sign in, and opens the start (Sell) while the restore is in flight", edge, async () => {
  await withEdgeApp({ seeds: { owner: OWNER_SEED } }, async (app) => {
    for (const [width, height] of VIEWPORTS) {
      await wrongSignIn(app, width, height);
      await app.click("^Connect my shop again$");
      await checkFormLayout(app, { screen: 93, title: "Connect my shop again", action: "Connect my shop again", content: "Choose a PIN and type it again.", width });
      const layout = await waitFor(() => app.evaluate(`(() => {
        const column = document.querySelector("[data-auth-column]");
        if (!column?.textContent.includes("Choose a PIN and type it again.")) return null;
        const controls = [...column.querySelectorAll("button,input")];
        const main = column.querySelector('[data-look="main"]');
        return {
          ready: !main.disabled,
          namePrefilled: column.querySelector('input[autocapitalize="words"]').value === "Ama Mensah",
          readOnlyTiles: column.querySelectorAll("dd").length,
          targets: controls.every((node) => node.getBoundingClientRect().height >= 48),
          fits: ${FRAME_FITS} && document.documentElement.scrollWidth <= innerWidth &&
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
    }
    await app.click("^Back$");
    await waitFor(() => app.evaluate(`document.querySelector("h1")?.textContent === "Sign in"`), "Back returns to Sign in");
    await typeInto(app, "[data-pin-field] input", PIN);
    await app.click("^Sign in$");
    await submitReconnect(app);
    // Reconnect returns to the app's start (layout_v2 point 2: Sell, no longer Home) without waiting for the push.
    await waitFor(() => app.evaluate(`[...document.querySelectorAll('[role="radio"][aria-label="Sell by amount"]')].some((b) => b.offsetParent) && window.__restoreStarted`), "the start (Sell) and the restore push");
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
      // Reconnect lands on the start (Sell); Home's content, with its big Sell button, is the Money tab root.
      await app.toHome();
      await app.evaluate(`Object.defineProperty(navigator, "onLine", { value: false, configurable: true }); window.dispatchEvent(new Event("offline"))`);
      // Measured until two readings 100 ms apart are equal: the chip and the strip may still be settling at 340px.
      let previous = null;
      const layout = await waitFor(async () => {
        const reading = await app.evaluate(`(() => {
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
      })()`);
        const same = reading && previous && JSON.stringify(reading) === previous;
        previous = reading ? JSON.stringify(reading) : null;
        if (same) return reading;
        await new Promise((resolve) => setTimeout(resolve, 100));
        return null;
      }, "paused strip, waiting chip and Sell content");
      assert.match(layout.chip, /^Waiting to sync \(\d+\)$/);
      assert.ok(layout.underHeader && layout.fullWidth && layout.fits && layout.clear, `${width}px: ${JSON.stringify(layout)}`);
      // Text size 17px: three lines at 340 (two before); layout.fits above says nothing is cut, clear that Sell stays tappable.
      assert.ok(layout.lines <= 3, `${width}px strip wraps to ${layout.lines} lines`);
      for (const type of ["mousePressed", "mouseReleased"]) {
        await app.send("Input.dispatchMouseEvent", { type, x: layout.x, y: layout.y, button: "left", clickCount: 1 });
      }
      await waitFor(() => app.evaluate(`!document.querySelector("[data-home-sell]") && Boolean(document.querySelector('[data-resend-progress="paused"]'))`), "Sell opens and still shows the strip");
    }
  });
});
