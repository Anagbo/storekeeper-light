import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { sameButtonsAsBefore } from "./helpers/roleWalk.js";

// rules_global.view_only_owner: for a salesperson nothing changes. An owner: roleWalkEdge.test.js.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

test("salesperson: the same buttons on every screen as before", { skip, timeout: 300_000 }, () => sameButtonsAsBefore("salesperson"));
