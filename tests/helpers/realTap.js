import { sleep } from "./edgeApp.js";

// A real press in the browser at a point of the window, by touch or by mouse: down, `ms`, up (the browser makes the click
// itself, and moves the focus as on a phone). `between` runs right after the finger is down, inside those ms.
export async function press(app, { x, y }, { touch = true, ms = 20, between = null } = {}) {
  if (touch) await app.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  else await app.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  const down = Date.now();
  await between?.();
  await sleep(Math.max(0, ms - (Date.now() - down)));
  if (touch) await app.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  else await app.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

// The window's height, as the phone's keyboard changes it (a desktop browser has none: this imitates it).
export const windowHeight = (app, width, height) => app.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
