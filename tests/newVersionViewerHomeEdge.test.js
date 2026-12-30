import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { MESSAGE_ENV, messageAtSizes } from "./helpers/newVersionLayout.js";
import { homeStands, withViewerApp } from "./helpers/viewerShopsApp.js";

test("A new version is ready on Home of the owner who may only look, whole at every size", { skip: !browser, timeout: 300_000 }, async () => {
  await withViewerApp({ two: { shops: 2 } }, (app) => messageAtSizes(app, "two", "viewer", homeStands), MESSAGE_ENV);
});
