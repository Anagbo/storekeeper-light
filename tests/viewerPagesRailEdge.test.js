import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { SIZES } from "./helpers/roleWalk.js";
import { pagesAtSizes } from "./helpers/viewerPages.js";

// The other sizes: viewerPagesEdge, viewerPagesWideEdge and viewerPagesFoldedEdge.test.js.
test("beside the rail his other pages show one shop, with the shop dropdown, and My money has All shops", { skip: !browser, timeout: 600_000 }, () => pagesAtSizes(SIZES.filter(([width]) => width >= 768 && width < 1280)));
