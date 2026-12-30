import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { POS_ROUTES, backRoute, createRouteState, showsBottomBar } from "../src/pos/routes.js";
import wiring from "../src/pos/wiring.json" with { type: "json" };
import { NOT_BUILT_YET } from "./helpers/notBuiltYet.js";

// Batch 16: the bottom bar shows only on 15, 20, 22, 24, 25, 32, 33 and 39 (wiring `bottom_bar`), and no other
// screen is left without a way back, to Home or to finish.
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Wiring component names that differ from the route names (same list as wp5.contract.test.js).
const routeOfComponent = (component) => ({
  SavedAsCredit: "CreditSaved",
  ItemPrice: "HowMuchIsItem",
  ItemQuantity: "HowManyItem",
  Settings: "SettingsProfitTools",
  HowMuchDoTheyOwe: "ManualDebtAmount",
  CorrectBalance: "DebtorDetail"
}[component] ?? component);

// Wiring 23 (14 Nov 2026): the Menu is a drawer over the page, not a route. It has no bar of its own;
// its dimmed layer covers the page's bar.
// Wiring 85 (2 Dec 2026): Your shops is a sheet over the Menu (a dialog on wide), not a route.
// Wiring 90 (5 Dec 2026): This phone has records from before is a sheet (a dialog on wide), not a route.
// Wiring 91 (5 Dec 2026): Records from before (salesperson) is a note on Home, not a route.
// Wiring 87 and 88 (5 Dec 2026): Who is selling? and Seller PIN are sheets (dialogs on wide), not routes.
// Wiring 92 (6 Dec 2026): You were removed / moved is a full-screen state drawn by PosApp, not a route.
const OVERLAYS = new Set(["AccountSheet", "ShopSwitcher", "LocalRecordsQuestion", "LocalRecordsNote", "WhoIsSelling", "SellerPin", "AccessLost"]);

test("the bar is shown on exactly the screens whose wiring says bottom_bar", () => {
  const byRoute = new Map();
  for (const [id, screen] of Object.entries(wiring.screens)) {
    assert.equal(typeof screen.bottom_bar, "boolean", `screen ${id} has a bottom_bar flag`);
    if (OVERLAYS.has(screen.component)) {
      assert.equal(screen.bottom_bar, false, `screen ${id} (an overlay) has no bar`);
      assert.equal(POS_ROUTES[screen.component], undefined, `screen ${id} (an overlay) is not a route`);
      continue;
    }
    if (NOT_BUILT_YET.screens.includes(id)) continue;
    const route = routeOfComponent(screen.component);
    assert.ok(POS_ROUTES[route], `screen ${id} (${screen.component}) has a route`);
    const bar = screen.bottom_bar;
    assert.equal(showsBottomBar(POS_ROUTES[route]), bar, `screen ${id} ${screen.name}: bar should be ${bar}`);
    if (byRoute.has(route)) assert.equal(byRoute.get(route), bar, `${route} is used by screens that disagree about the bar`);
    byRoute.set(route, bar);
  }
  const withBar = Object.entries(wiring.screens).filter(([, screen]) => screen.bottom_bar).map(([id]) => id).sort();
  // layout_v2 point 5 (V2-3b, 18 Dec 2026): My money 33 is the Money slot's root; its own flag now says so.
  // Upload items 95 and Upload stock 96 (29 Dec 2026).
  assert.deepEqual(withBar, ["15", "20", "22", "24", "25", "32", "33", "39", "95", "96"], "the contract's per-screen flags list the bar on 15, 20, 22, 24, 25, 32, 33, 39, 95 and 96");
});

test("no other route shows the bar, including the flow, setup and planned screens", () => {
  const shown = Object.values(POS_ROUTES).filter((route) => showsBottomBar(route)).sort();
  // layout_v2 point 5 (V2-3b): the five roots (Home 22, Items 39, Sell 20 and 15, Owed 32, Money: My money 33),
  // 24 and 25. Undone and changed of the owner who may only look has it too (picture owner-2).
  assert.deepEqual(shown, [
    POS_ROUTES.UndoneAndChanged,
    POS_ROUTES.CollectPayment, POS_ROUTES.Home, POS_ROUTES.MyItems, POS_ROUTES.MyMoney, POS_ROUTES.PeopleWhoOweYou,
    POS_ROUTES.Sell, POS_ROUTES.SellWithItems, POS_ROUTES.TodaysTransactions, POS_ROUTES.UploadItems, POS_ROUTES.UploadStock
  ].sort());
});

test("Upload items and Upload stock (95, 96): the bar on Choose file and on the result, not on the check list, which has its own two buttons", () => {
  const steps = [undefined, "choose", "check", "saved"];
  for (const route of [POS_ROUTES.UploadItems, POS_ROUTES.UploadStock]) {
    assert.deepEqual(steps.map((uploadStep) => showsBottomBar(route, { uploadStep })), [true, true, false, true], route);
  }
  assert.equal(showsBottomBar(POS_ROUTES.MyItems, { uploadStep: "check" }), true, "no other screen");
});

test("the app draws the bar from that same rule, and keeps the header and the side menu", () => {
  const app = read("src/pos/PosApp.jsx");
  // layout_v2 point 7 (V2-2): the same rule, and the bar also hides while a text field on Sell has focus.
  assert.match(app, /showsBottomBar\(route, routeState\.params\) && !typingOnSell && <PosBottomNav/);
  assert.doesNotMatch(app, /!isFocusedCollectionScreen && !isSetupFlow && <PosBottomNav/);
  assert.match(app, /<PosBottomNav/);
  // layout_v2 point 3 (17 Dec 2026): the header has no Home tile; the account button opens the sheet.
  assert.doesNotMatch(app, /<PosHeader[\s\S]*?onHome=/);
  assert.match(app, /<PosHeader[\s\S]*?onMenu=\{openMenu\}/);
  // wide_layout (21 Nov 2026): the phone layout (below 768px, layout.js) draws the header and the bar;
  // Wide screens draw the rail or sidebar instead. Full-screen auth routes can hide navigation.
  assert.match(app, /\{!layout\.wide && [^\n]*\(\s*<PosHeader/);
  assert.match(app, /\{!layout\.wide && showsBottomBar\(route, routeState\.params\) && !typingOnSell && <PosBottomNav/);
  assert.match(app, /layout\.wide &&[\s\S]{0,80}<PosSideNav/);
});

// ---- every screen without the bar still has a way back, to Home, or to finish ----

const EXIT_LABEL = /^(\u2039 )?(back|close|close menu|cancel|cancel request|cancel sale|done|home|skip|keep|continue)/i;
const EXIT_TARGETS = new Set(["BACK", "22", "FROM", "CANCELMOMO", "PAYOTHER"]);
// Actions that save or move forward are not a way out (16 Done saves the sale and stays off until the parts add up).
const FORWARD_TARGETS = new Set(["MOMO16", "MOMO27", "SAVECREDIT", "SAVE19", "NEXT17", "NEXT53", "MOMOOK", "SEND", "SAVEMOMO"]);
const hasContractExit = (screen) => screen.controls.some((control) => control.to && !FORWARD_TARGETS.has(control.to) &&
  (EXIT_LABEL.test(control.label.trim()) || EXIT_TARGETS.has(control.to)));

// The contract gives these no Back or Done; the code does (the extras kept in the contract's
// built_extras_kept / the audit). Each is checked in the source below.
const EXIT_IN_CODE_ONLY = {
  "16": { file: "src/pos/SplitPayment.jsx", fn: "SplitPayment", needle: "onClick={onBack}" },
  "17": { file: "src/pos/CreditScreens.jsx", fn: "WhoOwesYou", needle: "onClick={onBack}" },
  ManualDebtSaved:{ file: "src/pos/ManualDebtScreens.jsx", fn: "ManualDebtSaved", needle: "onClick={onDone}" }
};

function functionBody(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} exists`);
  const rest = source.slice(start + 10);
  const ends = ["\nexport ", "\nfunction "].map((marker) => rest.indexOf(marker)).filter((index) => index >= 0);
  return ends.length ? rest.slice(0, Math.min(...ends)) : rest;
}

// The contract gives these no way out on purpose (wiring 78, 30 Nov 2026: right after a sign-in that
// needs a new PIN, "No Back"); the header stays, so the app is never trapped.
const NO_EXIT_BY_CONTRACT = new Set(["78"]);

test("every screen without the bar has a contract exit (Back, Done, Cancel, Close or Home)", () => {
  const withoutExit = Object.entries(wiring.screens)
    .filter(([id, screen]) => !screen.bottom_bar && !hasContractExit(screen) && !NO_EXIT_BY_CONTRACT.has(id))
    .map(([id]) => id)
    .sort();
  assert.deepEqual(withoutExit, Object.keys(EXIT_IN_CODE_ONLY).sort(),
    "only the listed screens lack a contract exit; a new screen without one must be added to the contract or fixed");
});

test("the screens whose exit is only in the code really have it", () => {
  for (const [id, { file, fn, needle }] of Object.entries(EXIT_IN_CODE_ONLY)) {
    // A Back in the shared bottom row (PosBottomRow, 14 Dec 2026) is given as onBack={onBack}.
    const body = functionBody(read(file), fn);
    const found = body.includes(needle) || (needle === "onClick={onBack}" && /<PosBottomRow\b[^>]*onBack=\{onBack\}/.test(body));
    assert.ok(found, `screen ${id} (${fn}) renders its ${needle} button`);
  }
});

test("Back with no history goes to Sell (layout_v2 point 12), so a screen with Back can never trap the merchant", () => {
  const empty = createRouteState(POS_ROUTES.HowManyItem);
  assert.equal(backRoute(empty).current, POS_ROUTES.Sell);
  assert.equal(backRoute(empty).params.startRoot, true, "the start is resolved to 20 or 15 by the app");
});
