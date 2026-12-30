import { test } from "node:test";
import { browser, withEdgeApp } from "./helpers/edgeApp.js";
import { MESSAGE_ENV, messageAtSizes } from "./helpers/newVersionLayout.js";
import { shopSeed } from "./helpers/roleWalk.js";

test("A new version is ready on Home of the owner, whole at every size", { skip: !browser, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { owner: shopSeed("owner", { items: 4 }) }, env: MESSAGE_ENV, startUp: true }, (app) => messageAtSizes(app, "owner", "owner"));
});
