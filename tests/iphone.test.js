import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { before, test } from "node:test";
import { giveFile } from "../src/export/giveFile.js";
import { fromHomeScreen, isIphone } from "../src/lib/iphone.js";
import { DEVICES } from "./helpers/devices.js";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.iphone_home_screen_hint, and Excel and CSV on an iPhone. The real page is in iphoneHintEdge.test.js.
let Hint;
before(async () => { Hint = (await loadJsx("src/pos/IphoneHint.jsx")).default; });

const HINT = "Put StoreKeeper on your Home Screen first.";
const SPOKEN = "Tap Share, then Add to Home Screen. Open StoreKeeper from there and sign in. If you don’t see Share, tap ••• first.";

function onDevice(device, homeScreen, look) {
  const own = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const media = globalThis.matchMedia;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: DEVICES[device] });
  globalThis.matchMedia = () => ({ matches: homeScreen });
  try { return look(); } finally {
    Object.defineProperty(globalThis, "navigator", own);
    globalThis.matchMedia = media;
  }
}

test("an iPhone, an iPad and an iPad that calls itself a Mac; not a Mac, Android or Windows", () => {
  const found = Object.fromEntries(Object.entries(DEVICES).map(([name, nav]) => [name, isIphone(nav)]));
  assert.deepEqual(found, { iPhone: true, iPad: true, iPadAsMac: true, Mac: false, Android: false, Windows: false });
});

test("from the Home Screen: Safari's own mark or the display mode", () => {
  assert.equal(fromHomeScreen({ standalone: true }, {}), true);
  assert.equal(fromHomeScreen({}, { matchMedia: () => ({ matches: true }) }), true);
  assert.equal(fromHomeScreen({ standalone: false }, { matchMedia: () => ({ matches: false }) }), false);
  assert.equal(fromHomeScreen({}, {}), false);
});

test("the hint: only on an iPhone or iPad, and only in the browser", () => {
  for (const device of Object.keys(DEVICES)) {
    for (const homeScreen of [false, true]) {
      const words = onDevice(device, homeScreen, () => textOf(render({ type: Hint, props: {} }).tree));
      const wanted = ["iPhone", "iPad", "iPadAsMac"].includes(device) && !homeScreen;
      assert.equal(words.includes(HINT), wanted, `${device}, ${homeScreen ? "Home Screen" : "browser"}`);
      if (wanted) assert.ok(words.includes(SPOKEN), "one sentence for a screen reader");
    }
  }
});

test("the hint: its first sentence is bold, and only that one", () => {
  const { tree } = onDevice("iPhone", false, () => render({ type: Hint, props: {} }));
  const lines = [...walk(tree)].filter((node) => node.type === "p");
  assert.deepEqual(lines.map((line) => [textOf(line).startsWith(HINT), /\bfont-title\b/.test(line.props.className)]), [[true, true], [false, false]]);
});

test("Excel and CSV: the share sheet only from the Home Screen of an iPhone that can share files", async (context) => {
  const give = async (device, { homeScreen = true, canShare = true, share = async () => {} } = {}) => {
    const calls = { shared: [], saved: [] };
    const nav = { ...DEVICES[device], canShare: () => canShare, share: async (data) => { calls.shared.push([data.files[0].name, data.title]); await share(); } };
    const done = await giveFile("a,b", "text/csv;charset=utf-8", "Daily summary.csv", {
      nav, view: { matchMedia: () => ({ matches: homeScreen }) }, save: (...args) => calls.saved.push(args)
    });
    return [calls.shared, calls.saved, done];
  };
  const shared = [["Daily summary.csv", "Daily summary"]];
  const saved = [["a,b", "text/csv;charset=utf-8", "Daily summary.csv"]];
  assert.deepEqual(await give("iPhone"), [shared, [], true]);
  assert.deepEqual(await give("iPadAsMac"), [shared, [], true]);
  assert.deepEqual(await give("iPhone", { homeScreen: false }), [[], saved, true], "in the browser");
  assert.deepEqual(await give("iPhone", { canShare: false }), [[], saved, true]);
  assert.deepEqual(await give("Android"), [[], saved, true]);
  assert.deepEqual(await give("Windows"), [[], saved, true]);
  const failing = (name) => async () => { throw Object.assign(new Error(name), { name }); };
  const logged = context.mock.method(console, "error", () => {});
  assert.deepEqual(await give("iPhone", { share: failing("AbortError") }), [shared, [], false], "closed: no error, no tick");
  assert.equal(logged.mock.callCount(), 0);
  assert.deepEqual(await give("iPhone", { share: failing("NotAllowedError") }), [shared, saved, true], "refused: saved, as before");
});

test("apple-touch-icon: the icon file is there", () => {
  const href = /<link rel="apple-touch-icon" href="([^"]+)"/.exec(readFileSync(new URL("../index.html", import.meta.url), "utf8"))[1];
  assert.ok(existsSync(new URL(`../public${href}`, import.meta.url)));
});
