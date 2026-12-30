import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { SIZES } from "./helpers/roleWalk.js";
import { homeAtSizes } from "./helpers/viewerHomeLayout.js";

// The other half: viewerHomeLayoutEdge.test.js.
test("his Home beside the sidebar, open and folded: the cards fill their row, no amount is cut, every shop has a row, Show more after five", { skip: !browser, timeout: 600_000 }, () => homeAtSizes(SIZES.filter(([width]) => width >= 1280)));
