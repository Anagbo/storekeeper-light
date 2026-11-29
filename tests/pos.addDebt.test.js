import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { POS_LINKS, POS_ROUTES } from "../src/pos/routes.js";

// The old AddDebt screen was removed in Batch 13 (it was unreachable); 32's Add debt opens 17.
// The legacy saveAddedDebt helper was deleted in data model 1D (nothing used it).
test("Owed list Add debt opens 17 (the add-debt flow), and Done on the saved screen returns to 32", () => {
  const owedSource = readFileSync(new URL("../src/pos/OwedScreens.jsx", import.meta.url), "utf8");
  const appSource = readFileSync(new URL("../src/pos/PosApp.jsx", import.meta.url), "utf8");

  assert.ok(POS_LINKS.some((link) => (
    link.from === POS_ROUTES.PeopleWhoOweYou &&
    link.action === "addDebtJourney" &&
    link.to === POS_ROUTES.WhoOwesYou
  )));
  assert.match(owedSource, /onNavigate\("WhoOwesYou", \{ manualDebt: true \}\)/);
  assert.match(appSource, /switchTab\(POS_ROUTES\.PeopleWhoOweYou\)/);
});
