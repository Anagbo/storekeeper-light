import { isStandaloneDisplay } from "../pos/layout.js";

// An iPhone or iPad. An iPad can call itself a Mac: a Mac has no touch points.
export function isIphone(nav = globalThis.navigator) {
  const agent = nav?.userAgent ?? "";
  return /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && nav.maxTouchPoints > 1);
}

// The app runs from the Home Screen, not in a page of the browser.
export function fromHomeScreen(nav = globalThis.navigator, view = globalThis) {
  return nav?.standalone === true || isStandaloneDisplay(view);
}
