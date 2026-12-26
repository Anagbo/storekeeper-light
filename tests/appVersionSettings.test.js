import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// 47 Settings: the version line, for everyone who reaches it (the owner and a salesperson), phone and wide. It
// is the last thing on the page, except on the owner's wide page, where it ends the left column (the list of
// sections). The test build writes no values in, so it reads 0.0.0 and dev.
let m;
let shopId;
beforeEach(async () => { ({ m, shopId } = await freshShop()); });

for (const role of ["owner", "salesperson"]) {
  for (const width of [undefined, 1280]) {
    const inList = role === "owner" && width !== undefined;
    test(`${role}, ${width ? "wide" : "phone"}: ${inList ? "the list of sections" : "Settings"} ends with the version line`, async () => {
      const app = await openAs(m, shopId, role, { width });
      app.restoreConsole();
      await goTo(app, "SettingsProfitTools");
      const nodes = [...walk(app.view.tree)];
      const pages = nodes.filter((node) => node.type === "main");
      assert.equal(pages.length, 1);
      const lists = nodes.filter((node) => node.props?.["data-settings-list"] !== undefined);
      assert.equal(lists.length, inList ? 1 : 0);
      assert.match(textOf(inList ? lists[0] : pages[0]), /Version 0\.0\.0 \(dev\)\s*$/);
      const lines = nodes.filter((node) => node.props?.["data-app-version"] !== undefined);
      assert.equal(lines.length, 1);
      assert.equal(textOf(lines[0]), "Version 0.0.0 (dev)");
    });
  }
}
