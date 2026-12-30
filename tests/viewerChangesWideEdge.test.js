import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { SIZES } from "./helpers/roleWalk.js";
import { changesAtSizes } from "./helpers/viewerChangesWalk.js";

// The other half: viewerChangesEdge.test.js.
test("Undone and changed beside the sidebar, open and folded: every kind of row, long names, seven figures, 0, 8, 9 and 60 rows", { skip: !browser, timeout: 600_000 }, () => changesAtSizes(SIZES.filter(([width]) => width >= 1280)));
