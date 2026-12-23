import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { buildWhatsAppReminderText } from "../src/utils/whatsapp.js";
import { buildCollectionReceiptMessage } from "../src/pos/collectionReceipt.js";
import { buildPaymentReceipt } from "../src/pos/paymentReceipts.js";
import { buildSaleReceipt } from "../src/pos/receiptTemplates.js";
import { posText } from "../src/pos/i18n.js";
import { screenMoney, SCREEN_SYMBOL, SHARED_SYMBOL } from "./helpers/money.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}${entry.name}`;
    if (entry.isDirectory()) return walk(`${path}/`);
    return /\.(js|jsx)$/.test(entry.name) ? [{ path: path.slice(root.length), contents: readFileSync(path, "utf8") }] : [];
  });
}

test("F4/Q5: the reminder takes pesewas and shows the amount through the formatter as GH₵12.00", () => {
  const text = buildWhatsAppReminderText("Ama Mensah", 1200, "Market Shop");
  assert.match(text, /outstanding balance of \*GH₵12\.00\*\./);
  assert.doesNotMatch(text, /GH₵ /, "no space after the symbol");
});

test("F4: the reminder formats larger amounts like every other screen (thousands separator)", () => {
  assert.match(buildWhatsAppReminderText("Ama", 123450, "Shop"), /\*GH₵1,234\.50\*/);
});

test("F4: the reminder refuses an amount that is not whole pesewas, so a stale cedi caller fails loudly", () => {
  for (const bad of [12.5, 0.5, 0, -100, NaN, "1200", null, undefined]) {
    assert.equal(buildWhatsAppReminderText("Ama", bad, "Shop"), null, String(bad));
  }
});

test("F4: no caller passes cedis (amount / 100) to the reminder", () => {
  for (const file of walk(`${root}src/`)) {
    let from = file.contents.indexOf("buildWhatsAppReminderText(");
    while (from >= 0) {
      const call = file.contents.slice(from, from + 400);
      const end = call.search(/\)\s*(;|\n|,|&&|\?|:|\})/);
      assert.doesNotMatch(end > 0 ? call.slice(0, end) : call, /\/ ?100\b/, `${file.path} passes cedis to buildWhatsAppReminderText`);
      from = file.contents.indexOf("buildWhatsAppReminderText(", from + 1);
    }
  }
});

test("F4: the default collection receipt shows amounts through the formatter and still rejects bad amounts", () => {
  const result = {
    customerName: "Kofi", createdAt: Date.UTC(2026, 10, 9, 12), amountPesewas: 123450, remainingPesewas: 250000,
    parts: [{ paymentMethod: "cash", amountPesewas: 100000 }, { paymentMethod: "momo", amountPesewas: 23450 }]
  };
  const text = buildCollectionReceiptMessage(result, "Shop");
  assert.match(text, /Amount: GH₵1,234\.50 \(Cash GH₵1,000\.00, MoMo GH₵234\.50\)/);
  assert.match(text, /Still owed: GH₵2,500\.00/);
  assert.throws(() => buildCollectionReceiptMessage({ ...result, remainingPesewas: -1 }), TypeError);
  assert.throws(() => buildCollectionReceiptMessage({ ...result, remainingPesewas: 10.5 }), TypeError);
});

test("F4: the receipt templates show amounts through the formatter and still reject bad amounts", () => {
  const payment = buildPaymentReceipt({ shopName: "Shop", customerName: "Kofi", timestamp: Date.UTC(2026, 10, 9, 12), cashPesewas: 100000, momoPesewas: 23450, remainingPesewas: 250000 });
  assert.match(payment, /Received from Kofi: GH₵1,234\.50 \(Cash GH₵1,000\.00, MoMo GH₵234\.50\)/); // collection receipt text since 15 Nov 2026
  const sale = buildSaleReceipt({ shopName: "Shop", timestamp: Date.UTC(2026, 10, 9, 12), totalPesewas: 123450, cashPesewas: 123450 });
  assert.match(sale, /Total: GH₵1,234\.50/);
  assert.throws(() => buildPaymentReceipt({ shopName: "Shop", customerName: "Kofi", timestamp: Date.now(), cashPesewas: 100, remainingPesewas: 0.5 }), TypeError);
});

test("F4: the formatter lives in one dependency-free file that money.js re-exports, so the server can use it", async () => {
  const pure = await import("../src/lib/formatGhs.js");
  const money = await import("../src/lib/money.js");
  assert.equal(pure.formatGhs(26820), `${SCREEN_SYMBOL}268.20`);
  assert.equal(pure.formatGhs(26820, pure.SHARED_MONEY), `${SHARED_SYMBOL}268.20`);
  assert.equal(money.formatGhs, pure.formatGhs);
  assert.equal(money.formatGhsAmount, pure.formatGhsAmount);
  // 1G-2: formatGhs formats with the open shop, so it imports the country config and the shop state;
  // both are Dexie-free and import nothing else (no database).
  const importsOf = (path) => [...read(path).matchAll(/^import [^\n]*from "([^"]+)";/gm)].map((match) => match[1]).sort();
  assert.deepEqual(importsOf("src/lib/formatGhs.js"), ["../db/shopState.js", "./countries.js"], "formatGhs.js imports no database");
  assert.deepEqual(importsOf("src/db/shopState.js"), ["../lib/countries.js"]);
  assert.deepEqual(importsOf("src/lib/countries.js"), []);
  assert.doesNotMatch(read("src/lib/money.js"), /new Intl\.NumberFormat/, "the formatter is defined once");
});

test("Q5: no amount is hard-coded with GH₵ or ₵ in a component, template or message", () => {
  const allowed = new Set(["src/lib/formatGhs.js", "src/lib/money.js"]);
  const isComment = (line) => /^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line);
  const violations = [];
  for (const file of [...walk(`${root}src/`), ...walk(`${root}api/`)]) {
    if (allowed.has(file.path)) continue;
    file.contents.split(/\r?\n/).forEach((line, index) => {
      // The symbol (full GH₵ or short ₵) directly followed by a digit, "{" or "$" builds or hard-codes an amount.
      // "(GH₵)" and a lone symbol beside an input are currency labels and stay.
      if (!isComment(line) && /₵\s?(?:\d|\{|\$)/.test(line)) violations.push(`${file.path}:${index + 1}: ${line.trim().slice(0, 110)}`);
    });
  }
  assert.deepEqual(violations, []);
});

test("Q5: messages that name a zero amount take it from the formatter", () => {
  assert.equal(posText("sellItems.invalidPrice", { zero: `${screenMoney(0)}` }), `Enter a valid price greater than ${screenMoney(0)}.`);
  assert.equal(posText("credit.splitCashRequired", { zero: `${screenMoney(0)}` }), `Enter a cash amount greater than ${screenMoney(0)}.`);
  assert.equal(posText("credit.splitCashTooHigh", { amount: `${screenMoney(500)}` }), `Cash must be less than ${screenMoney(500)}.`);
  assert.match(read("src/pos/SetupScreens.jsx"), /t\("sellItems\.invalidPrice", \{ zero: formatGhs\(0\) \}\)/);
  assert.match(read("src/db/products.js"), /\$\{formatGhs\(0\)\}/);
  assert.match(read("src/utils/addDebt.js"), /\$\{formatGhs\(0\)\}/);
});

test("Q5: the screens that showed GH₵ plus a number now use the formatter", () => {
  assert.match(read("src/pos/ManualDebtScreens.jsx"), /\{formatGhs\(amountPesewas\)\}<\/strong>/);
});