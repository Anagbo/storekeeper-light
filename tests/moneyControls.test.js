import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_COMBINED, showShopRow } from "../src/pos/combinedMoney.js";

// rules_global.money_controls: the shop row is shown only when the person sees two or more shops, decided from
// the shop list, never from the role.
const info = (count) => ({ combine: true, shops: Array.from({ length: count }, (_, index) => ({ id: `s${index}` })) });

test("the shop row is shown only with two or more shops in the list", () => {
  assert.equal(showShopRow(NO_COMBINED), false);
  assert.equal(showShopRow(info(0)), false);
  assert.equal(showShopRow(info(1)), false);
  assert.equal(showShopRow(info(2)), true);
  assert.equal(showShopRow(info(3)), true);
});
