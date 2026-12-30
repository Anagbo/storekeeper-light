import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { SIZES } from "./helpers/roleWalk.js";
import { lostAtSizes } from "./helpers/viewerLostWalk.js";

// The page has no sidebar, so there is no folded size. The other half: viewerLostEdge.test.js.
test("removed or blocked, on wide: the page, after a reload again, no copy left, then Sign in", { skip: !browser, timeout: 600_000 }, () => lostAtSizes(SIZES.filter(([width, , folded]) => width >= 1000 && !folded)));
