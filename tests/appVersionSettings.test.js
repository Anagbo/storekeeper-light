import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// 47 Settings: the version line is the last thing on the page, for everyone who reaches it (the owner and a
// salesperson), phone and wide. The test build writes no values in, so it reads 0.0.0 and dev.
let m;
let shopId;
beforeEach(async () => { ({ m, shopId } = await freshShop()); });

for (const role of ["owner", "salesperson"]) {
  for (const width of [undefined, 1280]) {
    test(`${role}, ${width ? "wide" : "phone"}: Settings ends with the version line`, async () => {
      const app = await openAs(m, shopId, role, { width });
      app.restoreConsole();
      await goTo(app, "SettingsProfitTools");
      const nodes = [...walk(app.view.tree)];
      const pages = nodes.filter((node) => node.type === "main");
      assert.equal(pages.length, 1);
      assert.match(textOf(pages[0]), /Version 0\.0\.0 \(dev\)\s*$/);
      const lines = nodes.filter((node) => node.props?.["data-app-version"] !== undefined);
      assert.equal(lines.length, 1);
      assert.equal(textOf(lines[0]), "Version 0.0.0 (dev)");
    });
  }
}
