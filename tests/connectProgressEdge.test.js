import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wiring 75 CONNECT PROGRESS (ITEM 15) in a real browser at 340px: while a slow server (3 seconds) is
// waited for, “Connecting your shop…” shows above the disabled button with the spinner in it, nothing
// overflows and the targets stay 48px; after a refusal the progress goes and the red line shows.

const PIN = "482913";
const PROGRESS = "Connecting your shop…";
const SLOW_SEED = `
  await openFreshShop();
  const { saveShopName } = await import("./src/db/shops.js");
  const { setApiUrl } = await import("./src/sync/auth.js");
  await saveShopName("Market shop");
  await setApiUrl("http://stub.invalid");
  window.__registerCalls = 0;
  window.fetch = async (url) => {
    if (new URL(url).pathname === "/v1/auth/register-shop") {
      window.__registerCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return Response.json({ error: "registration_failed" }, { status: 409 });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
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

test("75 at 340px: the progress line and spinner while a slow server answers, no overflow, 48px targets", { skip: !browser, timeout: 180_000 }, async () => {
  await withEdgeApp({ seeds: { slow: SLOW_SEED } }, async (app) => {
    await app.open("slow", 340, 740);
    await app.openMenu("^Open menu$|^Menu$");
    await app.click("^Settings$");
    await app.click("^Connect my shop$");
    await typeInto(app, "[data-auth-column] input[autocapitalize=words]", "Ama Mensah");
    await typeInto(app, "[data-auth-column] input[type=tel]", "0244123456");
    await typeInto(app, "[data-pin-field] input", PIN);
    await typeInto(app, "[data-pin-field] + [data-pin-field] input", PIN);
    await app.click("^Connect my shop$");

    const during = await waitFor(() => app.evaluate(`(() => {
      const column = document.querySelector("[data-auth-column]");
      const line = column?.querySelector("#connect-reason");
      if (line?.textContent !== ${JSON.stringify(PROGRESS)}) return null;
      const button = column.querySelector('form button[type="submit"]');
      const controls = [...column.querySelectorAll("input, button")].filter((el) => el.getClientRects().length);
      const lineBox = line.getBoundingClientRect();
      const buttonBox = button.getBoundingClientRect();
      return {
        disabled: button.disabled,
        describedBy: button.getAttribute("aria-describedby"),
        spinner: Boolean(button.querySelector("svg")),
        lineAbove: lineBox.bottom <= buttonBox.top + 0.5,
        lineFont: parseFloat(getComputedStyle(line).fontSize),
        lineFits: lineBox.left >= 0 && lineBox.right <= innerWidth + 0.5 && line.scrollWidth <= line.clientWidth + 0.5,
        targets: controls.every((el) => el.getBoundingClientRect().height >= 48),
        buttonHeight: buttonBox.height,
        fits: column.scrollWidth <= column.clientWidth && document.documentElement.scrollWidth <= innerWidth &&
          controls.every((el) => {
            const { left, right } = el.getBoundingClientRect();
            return left >= -0.5 && right <= innerWidth + 0.5;
          }),
        helper: column.textContent.includes("Selling keeps working while your records are sent.")
      };
    })()`), "the progress line on 75");
    assert.equal(during.disabled, true, "the button is off");
    assert.equal(during.describedBy, "connect-reason", "the line is its reason");
    assert.equal(during.spinner, true, "the spinner is in the button");
    assert.equal(during.lineAbove, true, "the line sits above the button");
    assert.equal(during.lineFont, 13, "the line is a 13px helper line (wide_v2, 23 Dec 2026)");
    assert.equal(during.lineFits, true, "the line fits");
    assert.ok(during.buttonHeight >= 48, "48px button");
    assert.equal(during.targets, true, "48px targets");
    assert.equal(during.fits, true, "nothing overflows at 340px");
    assert.equal(during.helper, false, "no 93 helper line on 75");

    // A second submit while it runs (past the disabled button, as a fast double tap or Enter would).
    await app.evaluate(`document.querySelector("[data-auth-column] form").requestSubmit()`);
    const after = await waitFor(() => app.evaluate(`(() => {
      const column = document.querySelector("[data-auth-column]");
      const error = column?.querySelector("#connect-error");
      if (!error?.textContent.includes("This number already has a StoreKeeper account")) return null;
      return {
        progress: Boolean(column.querySelector("#connect-reason")),
        disabled: column.querySelector('form button[type="submit"]').disabled,
        calls: window.__registerCalls,
        fits: document.documentElement.scrollWidth <= innerWidth
      };
    })()`), "the refusal after 3 seconds", 15_000);
    assert.equal(after.progress, false, "the progress goes");
    assert.equal(after.disabled, false, "usable again");
    assert.equal(after.calls, 1, "the second tap sent nothing");
    assert.equal(after.fits, true);
  });
});
