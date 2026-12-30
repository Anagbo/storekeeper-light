import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sleep, waitFor, withEdgeApp } from "./edgeApp.js";
import { GOOD_LAYOUT, layoutOf, namesOn, openWalk, place, shopSeed, sizeName, walkAll } from "./roleWalk.js";

// The walk of the owner who may only look (rules_global.view_only_owner), at some of the sizes. VIEWER_SHOTS: a folder for
// pictures of Home, Items, Owed and a debtor.
const SHOTS = process.env.VIEWER_SHOTS;
const PICTURES = { Home: "home", Items: "items", Owed: "owed", "A debtor": "debtor" };

// The buttons that change, send or start something in the shop, by their accessible name. None of them is on a screen of his.
export const CHANGING = [
  /^Sell\b/, /^Next · /, /^Collect/, /^WhatsApp /, /^Remind/, /^Edit/, /^Add\b/, /^\+ /, /^New /, /^Get signature/, /^Correct/,
  /^Money spent/, /^Pay\b/, /^Stock arrived/, /^Count stock/, /^Upload/, /^Undo/, /^Delete/, /^Save$/, /^Set\b/, /^Connect my shop/,
  /^Skip for now/, /^Just numbers/, /^With items/, /^checkbox$/, /^Signature amount/, /^Prices/, /^MoMo payments/, /^Backup/,
  /^Add a shop/, /^Staff and devices/, /^Lock/
];

async function shoot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

export async function viewerWalk(sizes, note = () => {}) {
  const seeds = { full: shopSeed("viewer"), none: shopSeed("viewer", { items: 0, empty: true }), one: shopSeed("viewer", { items: 1 }) };
  const wrong = [];
  const look = async (app, at) => {
    const names = await namesOn(app);
    note(`${at}: ${names.join(" | ")}`);
    const changing = names.filter((name) => CHANGING.some((pattern) => pattern.test(name)));
    if (changing.length) wrong.push(`${at}: ${changing.join(" | ")}`);
    const layout = await layoutOf(app);
    if (JSON.stringify(layout) !== JSON.stringify(GOOD_LAYOUT)) wrong.push(`${at}: ${JSON.stringify(layout)}`);
  };
  await withEdgeApp({ seeds }, async (app) => {
    for (const size of sizes) {
      const at = sizeName(size);
      await openWalk(app, "full", size);
      assert.equal(await place(app), "Home", `${at}: he starts on Home`);
      const records = await app.evaluate("__records()");
      await walkAll(app, "viewer", size, async (stop) => {
        await look(app, `${at}, ${stop}`);
        if (PICTURES[stop]) await shoot(app, `${PICTURES[stop]}-${at.replace(" ", "-")}`);
        // Back from a tab or a row is Home (from Settings and a debtor it is the screen before).
        if (stop === "Items") {
          await app.evaluate("history.back()");
          await waitFor(async () => (await place(app)) === "Home", `${at}: Back from Items is Home`);
        }
        if (stop === "Today’s transactions" && size[0] < 768) {
          // A sale opened (the phone only): nothing to undo or to correct.
          await app.click("^Sale");
          await sleep(300);
          await look(app, `${at}, a sale`);
        }
      });
      assert.equal(await app.evaluate("__records()"), records, `${at}: no record was made, changed or queued`);
      assert.deepEqual((await app.evaluate("__asked")).filter((line) => /push/.test(line)), [], `${at}: nothing sent`);
    }
    for (const seed of ["none", "one"]) {
      const at = `${sizeName(sizes[0])}, ${seed === "none" ? "0 items" : "1 item"}`;
      await openWalk(app, seed, sizes[0]);
      for (const tab of ["Home", "Items", "Owed", "Money"]) {
        await app.tab(tab);
        await sleep(150);
        await look(app, `${at}, ${tab}`);
      }
    }
  });
  assert.deepEqual(wrong, []);
}
