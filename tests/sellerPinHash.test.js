import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { makeSellerHash, sellerPinHash, verifySellerPin } from "../src/lib/sellerPinHash.js";

// Shared phone, item 1: the seller PIN hash reproduces the contract's vectors on both paths (WebCrypto
// and the plain JavaScript one used on http, where crypto.subtle is missing).
const contract = JSON.parse(readFileSync(new URL("../docs/handoff/contract/shared-phone.json", import.meta.url), "utf8"));
const PATHS = [["WebCrypto", {}], ["plain JavaScript", { subtle: null }]];

test("the contract parameters are the ones the code uses", () => {
  assert.deepEqual(
    { algorithm: contract.pinHashing.algorithm, iterations: contract.pinHashing.iterations, saltBytes: contract.pinHashing.saltBytes, hashBytes: contract.pinHashing.hashBytes },
    { algorithm: "PBKDF2-HMAC-SHA256", iterations: 20000, saltBytes: 16, hashBytes: 32 }
  );
  assert.ok(contract.vectors.length >= 2);
});

for (const [name, options] of PATHS) {
  test(`${name}: both vectors give the contract hash, and verify says yes only for the right PIN`, async () => {
    for (const vector of contract.vectors) {
      assert.equal(await sellerPinHash(vector.pin, vector.salt, 20000, options), vector.hash, vector.pin);
      assert.equal(await verifySellerPin(vector.pin, { salt: vector.salt, hash: vector.hash, iterations: 20000 }, options), true);
    }
    const [first, second] = contract.vectors;
    assert.equal(await verifySellerPin(second.pin, { salt: first.salt, hash: first.hash, iterations: 20000 }, options), false);
  });

  test(`${name}: a new hash has a 16-byte salt and a 32-byte hash and checks back`, async () => {
    const made = await makeSellerHash("0007", options);
    assert.equal(made.iterations, 20000);
    assert.equal(Buffer.from(made.salt, "base64").length, 16);
    assert.equal(Buffer.from(made.hash, "base64").length, 32);
    assert.equal(await verifySellerPin("0007", made, options), true);
    assert.equal(await verifySellerPin("0008", made, options), false);
    assert.ok(!JSON.stringify(made).includes("0007"), "the PIN is not in what is kept");
  });
}

test("no PIN, a wrong length or no hash never matches", async () => {
  const [vector] = contract.vectors;
  for (const pin of ["", "482", "48210", "48a1", null]) assert.equal(await verifySellerPin(pin, vector), false);
  assert.equal(await verifySellerPin(vector.pin, { salt: vector.salt, hash: null }), false);
  await assert.rejects(() => makeSellerHash("12"));
});

test("both paths agree on a fresh salt", async () => {
  const salt = Buffer.from(Array.from({ length: 16 }, (_, index) => 255 - index)).toString("base64");
  assert.equal(await sellerPinHash("9999", salt, 20000, { subtle: null }), await sellerPinHash("9999", salt));
});
