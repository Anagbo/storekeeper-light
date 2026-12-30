import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { SIZES } from "./helpers/roleWalk.js";
import { viewerWalk } from "./helpers/viewerWalk.js";

// rules_global.view_only_owner, in real Edge on the phone and the rail: every screen of his has no button that changes
// something, nothing sticks out or is cut, and nothing is written. The sidebar: viewerWalkWideEdge.test.js.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

test("viewer, phone and rail: no button that changes something, and nothing written", { skip, timeout: 300_000 }, (t) => viewerWalk(SIZES.filter(([width]) => width < 1280), (line) => t.diagnostic(line)));
