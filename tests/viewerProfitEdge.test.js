import { test } from "node:test";
import { browser } from "./helpers/edgeApp.js";
import { profitWalk } from "./helpers/viewerProfitWalk.js";

// The same beside the sidebar: viewerProfitWideEdge.test.js.
test("on the phone nothing tells the owner who may only look a profit, a cost or the value of stock without the switch, on no page and in no file", { skip: !browser, timeout: 600_000 }, () => profitWalk([412, 915]));
