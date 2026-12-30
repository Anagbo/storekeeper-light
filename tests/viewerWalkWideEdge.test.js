import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { SIZES } from "./helpers/roleWalk.js";
import { viewerWalk } from "./helpers/viewerWalk.js";

// rules_global.view_only_owner, in real Edge with the sidebar, open and folded: as viewerWalkEdge.test.js.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

test("viewer, sidebar: no button that changes something, and nothing written", { skip, timeout: 300_000 }, (t) => viewerWalk(SIZES.filter(([width]) => width >= 1280), (line) => t.diagnostic(line)));
