import assert from "node:assert/strict";
import { test } from "node:test";
import { getShopState, updateShopState } from "../src/db/shopState.js";
import { shopCountryFields } from "../src/lib/countries.js";
import { formatGhs, formatGhsAmount, formatGhsCompactAmount, formatMoney, formatMoneyAmount, formatMoneyCompactAmount } from "../src/lib/formatGhs.js";
import { SCREEN_SYMBOL, screenMoney } from "./helpers/money.js";

// Data model 1G-2 step 2: formatMoney(minorUnits, shop) formats in the shop's currency with integer
// math; formatGhs keeps its name and signature and calls it with the open shop. For a GHS shop the
// text is exactly what it was before 1G-2.

// The formatter as it was before 1G-2 (commit 950a211), kept here as the reference.
function before(pesewas = 0) {
  const value = Number(pesewas);
  let negative = false; let whole = "0"; let fraction = 0;
  if (Number.isFinite(value)) {
    const magnitude = Math.round(Math.abs(value));
    negative = value < 0 && magnitude > 0;
    whole = String(Math.floor(magnitude / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    fraction = magnitude % 100;
  }
  const two = String(fraction).padStart(2, "0");
  const sign = negative ? "-" : "";
  return {
    ghs: `${sign}${SCREEN_SYMBOL}${whole}.${two}`,
    amount: `${sign}${whole}.${two}`,
    compact: `${sign}${whole}${fraction === 0 ? "" : `.${two.replace(/0$/, "")}`}`
  };
}

const AMOUNTS = [
  0, 1, 5, 9, 10, 50, 99, 100, 101, 110, 999, 1000, 1001, 1050, 9999, 10000, 12345, 99999, 100000,
  123456, 999999, 1000000, 1234567, 99999999, 123456789, 1000000000, 987654321012, Number.MAX_SAFE_INTEGER,
  -1, -99, -100, -12345, -123456789, -Number.MAX_SAFE_INTEGER,
  0.4, 0.5, 100.5, -0.5, -0.4, -0, "1250", "abc", "", null, undefined, NaN, Infinity, -Infinity
];

test("a GHS shop: formatGhs, formatGhsAmount and formatGhsCompactAmount give exactly the text of before", () => {
  assert.equal(getShopState().shopId, null, "no shop open: formatGhs reads it as a Ghana shop");
  for (const amount of AMOUNTS) {
    const expected = before(amount);
    assert.equal(formatGhs(amount), expected.ghs, `formatGhs(${String(amount)})`);
    assert.equal(formatGhsAmount(amount), expected.amount, `formatGhsAmount(${String(amount)})`);
    assert.equal(formatGhsCompactAmount(amount), expected.compact, `formatGhsCompactAmount(${String(amount)})`);
    assert.equal(formatMoney(amount, shopCountryFields("GH")), expected.ghs);
  }
  assert.equal(formatGhs(), `${screenMoney(0)}`);
});

test("an NGN shop: ₦, a comma every three digits, two decimals, minus before ₦", () => {
  const ng = shopCountryFields("NG");
  assert.equal(formatMoney(0, ng), "₦0.00");
  assert.equal(formatMoney(1, ng), "₦0.01");
  assert.equal(formatMoney(99, ng), "₦0.99");
  assert.equal(formatMoney(100, ng), "₦1.00");
  assert.equal(formatMoney(12345, ng), "₦123.45");
  assert.equal(formatMoney(150000000, ng), "₦1,500,000.00");
  assert.equal(formatMoney(-250050, ng), "-₦2,500.50");
  assert.equal(formatMoneyAmount(150000000, ng), "1,500,000.00");
  assert.equal(formatMoneyCompactAmount(250050, ng), "2,500.5");
  assert.equal(formatMoneyCompactAmount(250000, ng), "2,500");
});

test("formatGhs follows the open shop's currency; exponent 0 has no decimals", () => {
  const saved = getShopState();
  try {
    updateShopState(shopCountryFields("NG"));
    assert.equal(formatGhs(12345), "₦123.45");
    assert.equal(formatGhsAmount(12345), "123.45");
  } finally {
    updateShopState({ country: saved.country, currency: saved.currency, currencyExponent: saved.currencyExponent });
  }
  assert.equal(formatGhs(12345), `${screenMoney(12345)}`);
  assert.equal(formatMoney(12345, { currency: "NGN", currencyExponent: 0 }), "₦12,345");
  assert.equal(formatMoneyCompactAmount(12345, { currency: "NGN", currencyExponent: 0 }), "12,345");
});
