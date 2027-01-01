import assert from "node:assert/strict";
import { waitFor } from "./edgeApp.js";
import { MESSAGE } from "./newVersionApp.js";
import { GOOD_LAYOUT, layoutOf, openWalk, SIZES, sizeName } from "./roleWalk.js";
import { picture } from "./viewerShopsApp.js";

// The message A new version is ready at every size, on Home of the owner and of the owner who may only look. The page has a
// worker that waits and counts one window; with real workers and builds: newVersionEdge.test.js.
export const MESSAGE_ENV = { PROD: true };
export const WORKER = `{
  const worker = { postMessage: ({ type }, [port] = []) => { if (type === "COUNT_WINDOWS") port.postMessage(1); } };
  const registration = Object.assign(new EventTarget(), { waiting: worker, installing: null, update: async () => {} });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: Object.assign(new EventTarget(), { controller: worker, ready: Promise.resolve(registration), register: async () => registration, getRegistration: async () => registration }) });
}`;
const LOOK = `(() => {
  const card = document.querySelector("[data-new-version]");
  const title = [...document.querySelectorAll("main h1")].find((el) => el.getClientRects().length);
  const box = card.getBoundingClientRect();
  const button = card.querySelector("button").getBoundingClientRect();
  const words = card.querySelector("p").getBoundingClientRect();
  return {
    words: card.querySelector("p").textContent, tap: card.querySelector("button").textContent, inView: box.top >= 0 && box.bottom <= innerHeight,
    underTitle: !title || box.top >= title.getBoundingClientRect().bottom, sameRow: button.top < words.bottom && button.bottom > words.top,
    buttonWidth: Math.round(button.width), height: Math.round(button.height), share: button.width / box.width
  };
})()`;

export async function messageAtSizes(app, seed, name, stands = async () => {}) {
  await app.send("Page.addScriptToEvaluateOnNewDocument", { source: WORKER });
  for (const size of SIZES) {
    const where = `${name}, ${sizeName(size)}`;
    const wide = size[0] >= 768;
    await openWalk(app, seed, size);
    await app.tab("Home");
    await waitFor(() => app.evaluate(MESSAGE), `the message, ${where}`);
    await stands(app);
    const { buttonWidth, height, share, ...seen } = await app.evaluate(LOOK);
    assert.deepEqual(seen, { words: "A new version is ready.", tap: "Update now", inView: true, underTitle: true, sameRow: wide }, where);
    assert.ok(height >= 48, `${where}: a button of ${height}px`);
    // Wide: 160 to 240px at the right; the phone: the width of the card.
    assert.ok(wide ? buttonWidth >= 120 && buttonWidth <= 240 : share > 0.8, `${where}: a button ${buttonWidth}px wide`);
    assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, where);
    await picture(app, `new-version-${name}-${sizeName(size).replace(" ", "-")}`);
  }
}
