import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { CLOCK, HEIGHT, picture, SCREENS, SEEDS, WIDTH } from "./helpers/paletteScreens.js";

// The palette move changes no pixel with the default palette: pictures at 340px of Sell, Items, Owed, Money,
// Menu, Stock and What sells, compared with the pictures of the branch before the move. Tolerance 0.
//   PALETTE_PICTURES=<folder>          keeps the pictures there (run it on the old code)
//   PALETTE_PICTURES_BEFORE=<folder>   compares with the pictures kept there (run it on the new code)
// Without the two variables there is nothing to compare with, so the test is skipped. The pictures are not committed.

const KEEP = process.env.PALETTE_PICTURES;
const BEFORE = process.env.PALETTE_PICTURES_BEFORE;
const skip = !browser ? "no Chrome or Edge found (set HEADER_TEST_BROWSER)" : !KEEP && !BEFORE ? "set PALETTE_PICTURES and PALETTE_PICTURES_BEFORE to compare pictures" : false;

// The number of pixels that differ, and the box they are in (the browser decodes both pictures).
const differences = (app, before, after) => app.evaluate(`(async () => {
  const read = async (data) => {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  };
  const a = await read(${JSON.stringify(before)});
  const b = await read(${JSON.stringify(after)});
  if (a.width !== b.width || a.height !== b.height) return { size: [a.width, a.height, b.width, b.height] };
  let pixels = 0, left = a.width, top = a.height, right = -1, bottom = -1;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i] === b.data[i] && a.data[i + 1] === b.data[i + 1] && a.data[i + 2] === b.data[i + 2] && a.data[i + 3] === b.data[i + 3]) continue;
    const x = (i / 4) % a.width, y = Math.floor(i / 4 / a.width);
    pixels += 1;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return pixels ? { pixels, left, top, right, bottom } : null;
})()`);

test("the seven screens at 340px are pixel for pixel as before the palette move", { skip, timeout: 600_000 }, async () => {
  if (KEEP) mkdirSync(KEEP, { recursive: true });
  const changed = [];
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.send("Page.addScriptToEvaluateOnNewDocument", { source: CLOCK });
    for (const [name, reach] of SCREENS) {
      await app.open("shop", WIDTH, HEIGHT);
      await reach(app);
      await sleep(600);
      const after = await picture(app, name);
      if (KEEP) writeFileSync(join(KEEP, `${name}.png`), Buffer.from(after, "base64"));
      if (!BEFORE) continue;
      const file = join(BEFORE, `${name}.png`);
      assert.ok(existsSync(file), `${name}: no picture from before in ${BEFORE}`);
      const found = await differences(app, readFileSync(file).toString("base64"), after);
      if (found) changed.push({ name, ...found });
    }
  });
  assert.deepEqual(changed, [], "every screen looks exactly as before");
});
