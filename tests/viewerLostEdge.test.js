import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { SIZES } from "./helpers/roleWalk.js";
import { lostAtSizes } from "./helpers/viewerLostWalk.js";

// The other half: viewerLostWideEdge.test.js.
test("removed or blocked, on the phone and beside the rail: the page, after a reload again, no copy left, then Sign in", { skip: !browser, timeout: 600_000 }, () => lostAtSizes(SIZES.filter(([width]) => width < 1000)));
