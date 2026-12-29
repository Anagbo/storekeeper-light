import assert from "node:assert/strict";
import test from "node:test";
import { MAX_UPLOAD_BYTES } from "../src/upload/format.js";
import { decodeUpload, readUploadText } from "../src/upload/readFile.js";

// Upload rule 1: which files are read, and as what text.

const ascii = (text) => Uint8Array.from(text, (char) => char.charCodeAt(0));
const utf8 = (text) => new TextEncoder().encode(text);
const file = (name, bytes, more = {}) => ({ name, size: bytes.length, type: "", arrayBuffer: async () => bytes.slice().buffer, ...more });
const utf16 = (text, bigEndian) => Uint8Array.from([...text].flatMap((char) => {
  const code = char.charCodeAt(0);
  return bigEndian ? [code >> 8, code & 255] : [code & 255, code >> 8];
}));

test("the name must end in .csv, in any capitals; the reported type is ignored", async () => {
  for (const name of ["items.csv", "ITEMS.CSV", "my items.Csv", "a.b.csv"]) {
    for (const type of ["", "text/csv", "application/vnd.ms-excel", "image/png"]) {
      assert.deepEqual(await readUploadText(file(name, ascii("Item name"), { type })), { text: "Item name" }, `${name} ${type}`);
    }
  }
  for (const name of ["items.xlsx", "items", "csv", "items.csv.txt", ""]) {
    assert.deepEqual(await readUploadText(file(name, ascii("Item name"))), { problem: { code: "not_csv", name } });
  }
});

test("more than 1 MB is refused before anything is read; exactly 1 MB is read", async () => {
  let reads = 0;
  const arrayBuffer = async () => { reads += 1; return ascii("Item name").buffer; };
  assert.deepEqual(await readUploadText({ name: "a.csv", size: MAX_UPLOAD_BYTES + 1, arrayBuffer }),
    { problem: { code: "file_too_big", size: MAX_UPLOAD_BYTES + 1, max: 1_048_576 } });
  assert.equal(reads, 0);
  assert.deepEqual(await readUploadText({ name: "a.csv", size: MAX_UPLOAD_BYTES, arrayBuffer }), { text: "Item name" });
  assert.equal(reads, 1);
});

test("a file that cannot be read has its own code", async () => {
  const arrayBuffer = async () => { throw new Error("gone"); };
  assert.deepEqual(await readUploadText({ name: "a.csv", size: 5, arrayBuffer }), { problem: { code: "file_unreadable" } });
});

test("what is not text is refused with its own code", () => {
  const cases = [
    ["no bytes", new Uint8Array(), "file_empty"],
    ["spaces and lines only", ascii(" \r\n\t\r\n"), "file_empty"],
    ["only the UTF-8 mark", Uint8Array.of(0xef, 0xbb, 0xbf), "file_empty"],
    ["a renamed Excel file", Uint8Array.of(0x50, 0x4b, 3, 4, 0, 0, 1), "file_is_excel"],
    ["a renamed PDF", ascii("%PDF-1.7"), "file_is_pdf"],
    ["zero bytes", Uint8Array.of(0x89, 0x47, 0, 0, 0, 13, 1, 2, 3, 4), "file_not_text"],
    ["a zero byte far inside", ascii(`Item name\n${"a".repeat(5000)}\0`), "file_not_text"],
    ["UTF-16 with a mark", Uint8Array.of(0xff, 0xfe, ...utf16("Item name")), "file_utf16"],
    ["UTF-16 big-endian with a mark", Uint8Array.of(0xfe, 0xff, ...utf16("Item name", true)), "file_utf16"],
    ["UTF-16 without a mark", utf16("Item name\tQuantity"), "file_utf16"],
    ["UTF-16 big-endian without a mark", utf16("Item name\tQuantity", true), "file_utf16"]
  ];
  for (const [what, bytes, code] of cases) assert.deepEqual(decodeUpload(bytes), { problem: { code } }, what);
  assert.equal(decodeUpload(ascii("PK,Item name\n1,Milo")).text, "PK,Item name\n1,Milo", "a text that starts with the letters PK is no Excel file");
});

test("UTF-8 strictly, otherwise Windows-1252; the mark in front is removed", () => {
  assert.equal(decodeUpload(utf8("Pâté ₵5")).text, "Pâté ₵5");
  assert.equal(decodeUpload(utf8("\ufeffItem name")).text, "Item name");
  assert.equal(decodeUpload(Uint8Array.of(...ascii("P"), 0xe2, 0x74, 0xe9)).text, "Pâté");
  assert.equal(decodeUpload(Uint8Array.of(...ascii("Ama"), 0x92, 0x73, 0x20, 0x80, 0x96)).text, "Ama’s €–", "80 to 9F are Windows-1252, not control characters");
  assert.equal(decodeUpload(Uint8Array.of(0xef, 0xbb, 0xbf, 0x50, 0xe9)).text, "Pé");
});
