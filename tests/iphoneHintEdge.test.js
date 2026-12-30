import assert from "node:assert/strict";
import { test } from "node:test";
import { DEVICES } from "./helpers/devices.js";
import { browser, withEdgeApp } from "./helpers/edgeApp.js";
import { has } from "./helpers/edgeSale.js";
import { GOOD_LAYOUT, layoutOf, SIZES, sizeName } from "./helpers/roleWalk.js";
import { picture } from "./helpers/viewerShopsApp.js";

// rules_global.iphone_home_screen_hint on Sign in (74) in real Edge: the browsers of an iPhone, an iPad, Android and
// Windows, in the browser and from the Home Screen, and every size. Pictures: $env:VIEWER_PICTURES = "<folder>".
const SEED = `await openFreshShop(); (await import("./src/sync/signInFlow.js")).setStartRoute("SignIn");`;
const LOOK = `(() => {
  const hint = document.querySelector("[data-iphone-hint]");
  const phone = document.querySelector("main form input").getBoundingClientRect();
  if (!hint) return { hint: false, phone: phone.width > 0 };
  const box = hint.getBoundingClientRect();
  const texts = [...hint.querySelectorAll("p, p > span[aria-hidden]")];
  return {
    hint: true, phone: phone.width > 0, above: box.bottom <= phone.top, inside: box.left >= 0 && box.right <= innerWidth,
    bold: Number(getComputedStyle(texts[0]).fontWeight) > Number(getComputedStyle(texts[1]).fontWeight), small: texts.some((el) => parseFloat(getComputedStyle(el).fontSize) < 17),
    icon: hint.querySelectorAll("[aria-hidden] svg").length,
    spoken: [...hint.querySelectorAll("p")].map((p) => [...p.childNodes].filter((node) => node.nodeType === 3 || !node.hasAttribute("aria-hidden")).map((node) => node.textContent).join("").trim())
  };
})()`;
const SHOWN = {
  hint: true, phone: true, above: true, inside: true, bold: true, small: false, icon: 1,
  spoken: ["Put StoreKeeper on your Home Screen first.", "Tap Share, then Add to Home Screen. Open StoreKeeper from there and sign in. If you don’t see Share, tap ••• first."]
};
const ABSENT = { hint: false, phone: true };

test("the hint above the phone number: iPhone and iPad in the browser only, whole at every size", { skip: !browser, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { signIn: SEED } }, async (app) => {
    const as = async (device, width, height) => {
      const { userAgent, maxTouchPoints } = DEVICES[device];
      await app.send("Emulation.setUserAgentOverride", { userAgent });
      await app.send("Emulation.setTouchEmulationEnabled", maxTouchPoints ? { enabled: true, maxTouchPoints } : { enabled: false });
      await app.open("signIn", width, height);
      await has(app, "main form input", "Sign in");
      return app.evaluate(LOOK);
    };
    for (const size of SIZES.filter(([, , folded]) => !folded)) {
      const where = sizeName(size);
      assert.deepEqual(await as(size[0] < 700 ? "iPhone" : "iPadAsMac", size[0], size[1]), SHOWN, where);
      assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, where);
      await picture(app, `sign-in-hint-${where}`);
    }
    assert.deepEqual(await as("iPad", 768, 1024), SHOWN, "iPad");
    assert.deepEqual(await as("Android", 412, 915), ABSENT, "Android");
    assert.deepEqual(await as("Windows", 1280, 800), ABSENT, "Windows");
    // From the Home Screen.
    await app.send("Page.addScriptToEvaluateOnNewDocument", { source: `Object.defineProperty(navigator, "standalone", { value: true });` });
    assert.deepEqual(await as("iPhone", 412, 915), ABSENT, "iPhone, Home Screen");
    assert.deepEqual(await as("iPadAsMac", 768, 1024), ABSENT, "iPad, Home Screen");
  });
});
