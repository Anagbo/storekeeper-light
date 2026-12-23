import assert from "node:assert/strict";
import { test } from "node:test";
import { markOnDemand } from "../scripts/on-demand-files.mjs";
import { flushEffects, loadJsx, render } from "./helpers/renderJsx.js";

// When the page asks the service worker to keep the file an Excel export needs (src/export/keepExportFile.js). The real
// build and worker: exportKeptEdge.test.js.
test("the build marks the spreadsheet library, and only that", () => {
  const entries = [{ url: "index.html", revision: "1" }, { url: "assets/exceljs.min-abcd1234.js", revision: null }, { url: "assets/PosApp-abcd1234.js", revision: null }, { url: "assets/useExportLook-abcd1234.js", revision: null }];
  assert.deepEqual(markOnDemand(entries).manifest.map(({ url, onDemand }) => [url, onDemand]), [["index.html", undefined], ["assets/exceljs.min-abcd1234.js", true], ["assets/PosApp-abcd1234.js", undefined], ["assets/useExportLook-abcd1234.js", undefined]]);
});

const turns = async () => { for (let index = 0; index < 5; index += 1) await Promise.resolve(); };

async function phone(t, { allowed = true, onLine = true, saveData = false } = {}) {
  const asked = [];
  const heard = new Map();
  const navigator = {
    onLine,
    connection: { saveData },
    serviceWorker: { ready: Promise.resolve({ active: { postMessage: ({ type }) => asked.push(type) } }) }
  };
  const real = { navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"), window: Object.getOwnPropertyDescriptor(globalThis, "window") };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: navigator });
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: {
    addEventListener: (type, listener) => heard.set(type, listener),
    removeEventListener: (type, listener) => { if (heard.get(type) === listener) heard.delete(type); }
  } });
  t.after(() => {
    for (const [name, descriptor] of Object.entries(real)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  const { useKeepExportFile, firstScreenShown } = await loadJsx("tests/helpers/keepExportEntry.js");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const view = render({ type: function Phone() { useKeepExportFile(allowed); return null; }, props: {} });
  flushEffects(view);
  const pass = async (ms) => { await turns(); t.mock.timers.tick(ms); await turns(); };
  return { asked, heard, navigator, firstScreenShown, pass };
}

test("some seconds after the first screen, not before it", async (t) => {
  const { asked, firstScreenShown, pass } = await phone(t);
  await pass(60_000);
  assert.deepEqual(asked, [], "no first screen yet");
  firstScreenShown();
  await pass(4_000);
  assert.deepEqual(asked, []);
  await pass(1_000);
  assert.deepEqual(asked, ["KEEP_EXPORT_FILE"]);
});

test("a person who may not export: never", async (t) => {
  const { asked, heard, firstScreenShown, pass } = await phone(t, { allowed: false });
  firstScreenShown();
  await pass(60_000);
  assert.deepEqual([asked, heard.size], [[], 0]);
});

test("no network: asked when it comes back", async (t) => {
  const { asked, heard, navigator, firstScreenShown, pass } = await phone(t, { onLine: false });
  firstScreenShown();
  await pass(60_000);
  assert.deepEqual(asked, []);
  navigator.onLine = true;
  heard.get("online")();
  await turns();
  assert.deepEqual(asked, ["KEEP_EXPORT_FILE"]);
});

test("a browser that saves data: not asked, also when the network comes back", async (t) => {
  const { asked, heard, firstScreenShown, pass } = await phone(t, { saveData: true });
  firstScreenShown();
  await pass(60_000);
  heard.get("online")();
  await turns();
  assert.deepEqual(asked, []);
});
