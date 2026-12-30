import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { sameButtonsAsBefore } from "./helpers/roleWalk.js";

// rules_global.view_only_owner: for an owner nothing changes. A salesperson: roleWalkSalespersonEdge.test.js.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

test("owner: the same buttons on every screen as before", { skip, timeout: 300_000 }, () => sameButtonsAsBefore("owner"));
