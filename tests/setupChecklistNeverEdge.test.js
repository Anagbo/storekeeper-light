import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep } from "./helpers/edgeApp.js";
import { cardsDrawn, drawn, toHome, until, WIDTHS, withSetupShops } from "./helpers/setupCardEdge.js";

// rules_global.setup_checklist, DRAWING, in real Edge at 340 and 1280px: a shop that is finished or skipped, a salesperson
// and a locked owner phone never have the setup card, in any state ever drawn; a Just numbers shop has no item rows; and
// the last required step takes the card away with nothing in between.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

for (const [width, height] of WIDTHS) {
  test(`${width}px: a finished or skipped shop, a salesperson and a locked phone never have the card; the last step takes it away`, { skip, timeout: 240_000 }, async () => {
    await withSetupShops(async (app) => {
      for (const seed of ["finished", "finishedStaffNotKnown", "finishedNumbers", "skipped", "salesperson", "locked"]) {
        await app.open(seed, width, height);
        for (const visit of ["first", "second"]) {
          await toHome(app);
          await sleep(500);
          assert.deepEqual([...new Set(await drawn(app))], ["Home"], `${width}px, ${seed}: every state drawn, ${visit} visit`);
          await app.toSell();
        }
      }

      await app.open("numbers", width, height);
      await toHome(app);
      const NUMBERS = "0 of 2 done | Receive MoMo payments | Connect my shop | Add a salesperson";
      await until(app, NUMBERS, `${width}px: Just numbers`);
      assert.deepEqual(await cardsDrawn(app), [NUMBERS]);

      await app.open("almost", width, height);
      await toHome(app);
      // A shop that is not connected has no salesperson, whatever list was kept.
      const ALMOST = "2 of 3 done | Add items (Done) | Receive MoMo payments (Done) | Connect my shop | Add a salesperson";
      await until(app, ALMOST, `${width}px: only Connect my shop is left`);
      assert.deepEqual(await cardsDrawn(app), [ALMOST]);
      await app.evaluate("__do.connect()");
      await until(app, "Home", `${width}px: finished, the card is gone`);
      await sleep(400);
      assert.deepEqual(await drawn(app), ["Home"], `${width}px: straight from the last step to no card`);
    });
  });
}
