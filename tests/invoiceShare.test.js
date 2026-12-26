import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { shareInvoice } from "../src/pos/invoice/shareInvoice.js";

// rules_global.invoice: the finished file goes to the share sheet, or is saved where files cannot be shared;
// the writer, the builder and the fonts are one lazy chunk, kept on the phone for offline.
const file = new File(["%PDF-1.7"], "INV-K7M2-A-0001.pdf", { type: "application/pdf" });
const never = () => assert.fail("not saved");

test("share: the file and its number, straight from the tap", async () => {
  const calls = [];
  const nav = { canShare: ({ files }) => files[0] === file, share: async (data) => { calls.push(data); } };
  const done = shareInvoice(file, { nav, save: never });
  assert.equal(calls.length, 1, "share() is called before anything is awaited");
  await done;
  assert.deepEqual(calls, [{ files: [file], title: "INV-K7M2-A-0001" }]);
});

test("a browser that cannot share files saves the file", async () => {
  for (const nav of [{}, { share: never }, { canShare: () => false, share: never }]) {
    const saved = [];
    await shareInvoice(file, { nav, save: (...args) => saved.push(args) });
    assert.deepEqual(saved, [[file, "application/pdf", "INV-K7M2-A-0001.pdf"]]);
  }
});

test("a closed share sheet is not an error and saves nothing; a share the browser refuses saves the file", async (context) => {
  const failing = (name) => ({ canShare: () => true, share: async () => { throw Object.assign(new Error(name), { name }); } });
  const logged = context.mock.method(console, "error", () => {});
  await shareInvoice(file, { nav: failing("AbortError"), save: never });
  assert.equal(logged.mock.callCount(), 0);
  const saved = [];
  await shareInvoice(file, { nav: failing("NotAllowedError"), save: (...args) => saved.push(args) });
  assert.deepEqual(saved, [[file, "application/pdf", "INV-K7M2-A-0001.pdf"]]);
});

const root = new URL("../src/", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
const files = readdirSync(root, { recursive: true }).map((entry) => String(entry).replaceAll("\\", "/")).filter((path) => /\.jsx?$/.test(path));
const importing = (name) => files.filter((path) => new RegExp(`["'][^"']*/${name}(\\?url)?["']`).test(withoutComments(read(path))));

test("lazy: only loadInvoice.js names the chunk, once, inside import(); its parts are named only inside it", () => {
  assert.deepEqual(importing("invoiceFile\\.js"), ["pos/invoice/loadInvoice.js"]);
  const code = withoutComments(read("pos/invoice/loadInvoice.js"));
  assert.match(code, /\bimport\(\s*"\.\/invoiceFile\.js"\s*\)/);
  assert.equal(code.match(/invoiceFile/g).length, 1);
  // The PDF receipt (rules_global.pdf_receipt) is in the same chunk: its builder shares the invoice's look and writer.
  assert.deepEqual(importing("buildReceipt\\.js"), ["pos/invoice/invoiceFile.js"]);
  assert.deepEqual(importing("buildInvoice\\.js").sort(), ["pos/invoice/buildReceipt.js", "pos/invoice/invoiceFile.js"]);
  assert.deepEqual(importing("pdfWriter\\.js").sort(), ["pos/invoice/buildInvoice.js", "pos/invoice/buildReceipt.js"]);
  assert.deepEqual(importing("StoreKeeperInvoice-\\w+\\.ttf"), ["pos/invoice/invoiceFile.js"]);
});

test("offline: the fonts are in the worker's list of every phone", () => {
  const config = readFileSync(new URL("../vite.config.js", import.meta.url), "utf8");
  assert.match(config.match(/globPatterns:\s*\[([^\]]*)\]/)[1], /[{,]ttf[,}]/);
});
