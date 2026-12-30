import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { SIZES } from "./helpers/roleWalk.js";
import { pagesAtSizes } from "./helpers/viewerPages.js";

// The other sizes: viewerPagesEdge, viewerPagesRailEdge and viewerPagesFoldedEdge.test.js.
test("beside the open sidebar his other pages show one shop, with the shop dropdown, and My money has All shops", { skip: !browser, timeout: 600_000 }, () => pagesAtSizes(SIZES.filter(([width, , folded]) => width >= 1280 && !folded)));
