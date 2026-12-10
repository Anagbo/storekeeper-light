// Fast typing on an amount pad in real Edge (tests/helpers/edgeApp.js). Each key is a real input event
// over DevTools, so every key is its own browser task, as a person typing fast gives.
// mode "burst": every event is sent back to back, none awaited before the next is sent.
// mode "frame": one animation frame between keys.
// Keyboard keys: "0" to "9" and "Backspace". Pad taps: the key labels, "Delete" for the grey key.
import { sleep, waitFor } from "./edgeApp.js";
import { screenMoney } from "./money.js";

const NEXT_FRAME = "new Promise((resolve) => requestAnimationFrame(() => resolve(true)))";

function keyEvents(key) {
  const named = key === "Backspace" ? { key, code: "Backspace", windowsVirtualKeyCode: 8 } : { key, code: `Digit${key}`, windowsVirtualKeyCode: key.charCodeAt(0) };
  return [
    { type: "keyDown", ...named, ...(key === "Backspace" ? {} : { text: key }) },
    { type: "keyUp", ...named }
  ];
}

async function sendAll(app, groups, mode) {
  if (mode === "burst") {
    await Promise.all(groups.flat().map(([method, params]) => app.send(method, params)));
    return;
  }
  for (const group of groups) {
    for (const [method, params] of group) await app.send(method, params);
    await app.evaluate(NEXT_FRAME);
  }
}

export function pressKeys(app, keys, mode) {
  return sendAll(app, keys.map((key) => keyEvents(key).map((event) => ["Input.dispatchKeyEvent", event])), mode);
}

// Taps the pad keys at their centres (the first visible [data-amount-keypad]).
export async function tapKeys(app, keys, mode) {
  const centres = await waitFor(() => app.evaluate(`(() => {
    const pad = [...document.querySelectorAll("[data-amount-keypad]")].find((el) => el.getClientRects().length);
    if (!pad) return null;
    const out = {};
    for (const button of pad.querySelectorAll("button")) {
      const r = button.getBoundingClientRect();
      const name = button.textContent.trim() || "Delete";
      out[name] = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    return out;
  })()`), "an amount keypad");
  return sendAll(app, keys.map((key) => {
    const { x, y } = centres[key];
    return [
      ["Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }],
      ["Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }]
    ];
  }), mode);
}

// What `expression` shows once it equals `want` and still does 400ms later; otherwise what it shows after 5s.
export async function settledText(app, expression, want) {
  let last;
  try {
    await waitFor(async () => (last = await app.evaluate(expression)) === want, want, 5000);
  } catch {
    return last;
  }
  await sleep(400);
  return app.evaluate(expression);
}

// What the pad shows comes from the app's formatter in its screen form (₵), never typed here.
const EMPTY = screenMoney(0);
export const FAST_CASES = [
  { name: "7 digits, back to back", keys: [..."1234567"], mode: "burst", want: screenMoney(123456700) },
  { name: "7 digits, one frame apart", keys: [..."1234567"], mode: "frame", want: screenMoney(123456700) },
  { name: "1234, Backspace, 5, 6, back to back", keys: ["1", "2", "3", "4", "Backspace", "5", "6"], mode: "burst", want: screenMoney(1235600) },
  { name: "1234, Backspace, 5, 6, one frame apart", keys: ["1", "2", "3", "4", "Backspace", "5", "6"], mode: "frame", want: screenMoney(1235600) }
];

// Runs every case `times` times on one open screen: `type(keys, mode)` types, `clear()` empties the pad;
// returns the failed runs as text.
export async function runFastCases({ app, at, shown, type, clear, times = 5 }) {
  const failures = [];
  for (const fastCase of FAST_CASES) {
    for (let run = 1; run <= times; run += 1) {
      await clear();
      const empty = await settledText(app, shown, EMPTY);
      if (empty !== EMPTY) { failures.push(`${at} ${fastCase.name} run ${run}: pad not cleared (showing ${empty})`); continue; }
      await type(fastCase.keys, fastCase.mode);
      const got = await settledText(app, shown, fastCase.want);
      if (got !== fastCase.want) failures.push(`${at} ${fastCase.name} run ${run}: showing ${got}, typed ${fastCase.want}`);
    }
  }
  return failures;
}
