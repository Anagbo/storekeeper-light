import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { createPdf, readTrueType } from "../src/pos/invoice/pdfWriter.js";
import { invoiceFonts, readPdf } from "./helpers/readPdf.js";

// The app's own PDF writer (rules_global.invoice). readPdf checks the header, %%EOF, startxref, every xref
// offset and stream length, the page count, and reads the text through the ToUnicode maps.

const deflate = async (bytes) => new Uint8Array(deflateSync(bytes));
const newPdf = (extra) => createPdf({ fonts: invoiceFonts(), width: 595, height: 842, ...extra });
const INK = { font: "regular", size: 10, color: "#0F172A" };

test("the font reader: both fonts hold the letters an invoice needs", () => {
  for (const { bytes, name } of Object.values(invoiceFonts())) {
    const font = readTrueType(bytes);
    for (const character of "AZaz09 .,:()-/’·…₵ƆɔƐɛŊŋ") assert.ok(font.glyphs.get(character.codePointAt(0)) > 0, `${name}: ${character}`);
    assert.ok(font.widths.length > 100);
    assert.ok(font.widths.every((width) => width >= 0 && width < 3000));
    assert.ok(font.ascent > 0 && font.descent < 0);
  }
});

test("the font reader: a cmap of format 12 reaches characters past U+FFFF", () => {
  // A made font: only the tables the reader asks for, one format 12 group U+1F600..U+1F601 -> 1..2.
  const names = ["head", "hhea", "maxp", "hmtx", "cmap"];
  const bytes = new Uint8Array(12 + 16 * names.length + 256);
  const view = new DataView(bytes.buffer);
  view.setUint16(4, names.length);
  const at = {};
  names.forEach((name, index) => {
    at[name] = 12 + 16 * names.length + index * 50;
    bytes.set(new TextEncoder().encode(name), 12 + index * 16);
    view.setUint32(12 + index * 16 + 8, at[name]);
  });
  view.setUint16(at.head + 18, 2000);
  view.setUint16(at.hhea + 34, 2);
  view.setUint16(at.maxp + 4, 3);
  view.setUint16(at.hmtx, 500);
  view.setUint16(at.hmtx + 4, 1200);
  view.setUint16(at.cmap + 2, 1);
  view.setUint16(at.cmap + 4, 3);
  view.setUint16(at.cmap + 6, 10);
  view.setUint32(at.cmap + 8, 12);
  view.setUint16(at.cmap + 12, 12);
  view.setUint32(at.cmap + 24, 1);
  view.setUint32(at.cmap + 28, 0x1f600);
  view.setUint32(at.cmap + 32, 0x1f601);
  view.setUint32(at.cmap + 36, 1);
  const font = readTrueType(bytes);
  assert.deepEqual([...font.glyphs], [[0x1f600, 1], [0x1f601, 2]]);
  assert.deepEqual(font.widths, [250, 600, 600], "scaled to 1000; the last metric repeats");
});

for (const [how, pack] of [["deflated", deflate], ["not deflated (a browser without CompressionStream)", undefined]]) {
  test(`a file of three pages, ${how}: right offsets, both fonts whole, the text reads back`, async () => {
    const pdf = newPdf({ title: "INV-K7M2-A-0001" });
    const first = pdf.addPage();
    first.text("₵ 1,250.00", 40, 60, INK);
    first.text("Ɔɔ Ɛɛ Ŋŋ", 40, 80, { ...INK, font: "bold", size: 14 });
    pdf.addPage().text("Ama’s Shop · (50%) \\ <b>", 40, 60, INK);
    pdf.addPage();
    const file = readPdf(await pdf.save(pack));
    assert.equal(file.title, "INV-K7M2-A-0001");
    assert.deepEqual(file.pages.map(({ text }) => text), ["₵ 1,250.00\nƆɔ Ɛɛ Ŋŋ", "Ama’s Shop · (50%) \\ <b>", ""]);
    assert.deepEqual(file.pages[0].texts[1], { font: "StoreKeeperInvoice-Bold", size: 14, x: 40, y: 762, text: "Ɔɔ Ɛɛ Ŋŋ" });
    const { regular, bold } = invoiceFonts();
    assert.equal(file.fontFiles.length, 2);
    assert.ok(file.fontFiles[0].equals(Buffer.from(regular.bytes)));
    assert.ok(file.fontFiles[1].equals(Buffer.from(bold.bytes)));
    assert.equal(pdf.missingCharacters, 0);
    for (const kind of ["/Subtype /Type0", "/Subtype /CIDFontType2", "/Encoding /Identity-H", "/ToUnicode", "/FontFile2"]) assert.equal(file.raw.split(kind).length - 1, 2, kind);
  });
}

test("measuring and right-aligned text use the font's own widths", async () => {
  const pdf = newPdf();
  const { widths, glyphs } = readTrueType(invoiceFonts().bold.bytes);
  const expected = [..."85.00"].reduce((sum, character) => sum + widths[glyphs.get(character.codePointAt(0))], 0) * 12 / 1000;
  const style = { font: "bold", size: 12 };
  assert.ok(Math.abs(pdf.measure("85.00", style) - expected) < 1e-9);
  pdf.addPage().text("85.00", 500, 100, { ...style, color: "#000000", align: "right" });
  const [text] = readPdf(await pdf.save()).pages[0].texts;
  assert.ok(Math.abs(text.x + expected - 500) < 0.001);
});

test("a character the font lacks is the font's empty box and is counted", async () => {
  const pdf = newPdf();
  pdf.addPage().text("Rice 😀漢", 40, 60, INK);
  assert.equal(pdf.missingCharacters, 2);
  assert.equal(readPdf(await pdf.save()).pages[0].text, "Rice \uFFFD\uFFFD");
});

test("lines and shapes: from the top of the page, filled or a border, round corners", async () => {
  const pdf = newPdf();
  const page = pdf.addPage();
  page.line(40, 100, 555, 100, { color: "#CBD5E1", thickness: 0.75 });
  page.rect(40, 200, 100, 50, { fill: "#FF0000" });
  page.rect(40, 300, 100, 50, { stroke: "#000000", radius: 8 });
  const [line, box, round] = readPdf(await pdf.save()).pages[0].content.split("\n");
  assert.equal(line, "0.796 0.835 0.882 RG 0.75 w 40 742 m 555 742 l S");
  assert.equal(box, "1 0 0 rg 40 592 100 50 re f");
  assert.match(round, /^0 0 0 RG 1 w 48 542 m .* c h S$/);
  assert.equal(round.split(" c").length - 1, 4);
  assert.throws(() => page.line(0, 0, 1, 1, { color: "red" }), TypeError);
});
