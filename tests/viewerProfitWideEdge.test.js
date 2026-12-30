import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { profitWalk } from "./helpers/viewerProfitWalk.js";

// The same on the phone: viewerProfitEdge.test.js.
test("beside the sidebar nothing tells the owner who may only look a profit, a cost or the value of stock without the switch, on no page and in no file", { skip: !browser, timeout: 600_000 }, () => profitWalk([1440, 900]));
