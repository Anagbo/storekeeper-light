import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { ownerViewersAtSizes } from "./helpers/ownerViewersWalk.js";
import { SIZES } from "./helpers/roleWalk.js";

// The other half: ownerViewersWideEdge.test.js.
test("an owner adds an owner who may only look, moves his switch, resets his PIN and removes him, on the phone and beside the rail", { skip: !browser, timeout: 600_000 }, () => ownerViewersAtSizes(SIZES.filter(([width]) => width < 1280)));
